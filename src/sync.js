import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  browserLocalPersistence,
  setPersistence
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  collection,
  getDoc,
  getDocs,
  onSnapshot,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';

// Each array in app state is stored as one Firestore document per item, so
// strip/doctor photos never push a single document past Firestore's 1 MB limit.
const COLLECTIONS = ['medicines', 'careTeam', 'history'];
const SETTINGS_FIELDS = ['soundEnabled', 'voiceEnabled', 'selectedTone', 'musicUrl', 'streak', 'lastStreakDate'];
const META_KEY = 'medtrack_sync_meta_v1';
const MAX_BATCH_OPS = 450;

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

const isConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);

const ui = {
  status: 'off',
  message: '',
  user: null
};

let auth = null;
let db = null;
let activeUid = null;
let unsubscribers = [];
let remoteParts = null;
let pushScheduled = false;

function bridge() {
  return window.MedTrackBridge;
}

// ---------- Hashing & state shaping ----------

function hashString(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(value)
    .filter(k => value[k] !== undefined)
    .sort()
    .map(k => JSON.stringify(k) + ':' + stableStringify(value[k]))
    .join(',') + '}';
}

function pickSettings(state) {
  const settings = {};
  SETTINGS_FIELDS.forEach(field => {
    if (state[field] !== undefined) settings[field] = state[field];
  });
  return settings;
}

function docKey(item, collectionName, index) {
  if (!item.id) {
    item.id = `${collectionName}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`;
  }
  return String(item.id).replace(/\//g, '_');
}

// History is newest-first and grows with unshift(), so its order counts up from
// the oldest entry; that keeps existing entries' order stable when one is added.
function toDocs(state, collectionName) {
  const items = Array.isArray(state[collectionName]) ? state[collectionName] : [];
  const docs = new Map();
  items.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const order = collectionName === 'history' ? items.length - 1 - index : index;
    docs.set(docKey(item, collectionName, index), { ...item, _order: order });
  });
  return docs;
}

function computeHashes(state) {
  const hashes = { settings: hashString(stableStringify(pickSettings(state))) };
  COLLECTIONS.forEach(name => {
    hashes[name] = {};
    toDocs(state, name).forEach((data, key) => {
      hashes[name][key] = hashString(stableStringify(data));
    });
  });
  return hashes;
}

function stripOrder(data) {
  const { _order, ...rest } = data;
  return rest;
}

function assembleState(settings, collections) {
  const state = { ...settings };
  COLLECTIONS.forEach(name => {
    const items = collections[name] || [];
    const sorted = [...items].sort((a, b) => (a._order ?? 0) - (b._order ?? 0));
    if (name === 'history') sorted.reverse();
    state[name] = sorted.map(stripOrder);
  });
  return state;
}

// ---------- Sync metadata (per-device record of what Firestore already has) ----------

function loadMeta() {
  try {
    return JSON.parse(window.localStorage.getItem(META_KEY) || 'null');
  } catch (e) {
    return null;
  }
}

function saveMeta(meta) {
  try {
    if (meta) window.localStorage.setItem(META_KEY, JSON.stringify(meta));
    else window.localStorage.removeItem(META_KEY);
  } catch (e) {
    // Storage may be unavailable in sandboxed previews; sync still works for this session.
  }
}

let syncedHashes = null;

function setSyncedHashes(uid, hashes) {
  syncedHashes = hashes;
  saveMeta({ uid, hashes });
}

// ---------- Firestore I/O ----------

function userRef(uid) {
  return doc(db, 'users', uid);
}

async function commitChunks(ops) {
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const batch = writeBatch(db);
    ops.slice(i, i + MAX_BATCH_OPS).forEach(op => op(batch));
    await batch.commit();
  }
}

function pushState(state) {
  if (!activeUid || !syncedHashes) return Promise.resolve();
  const uid = activeUid;
  const current = computeHashes(state);
  const ops = [];

  if (current.settings !== syncedHashes.settings) {
    const settings = pickSettings(state);
    ops.push(batch => batch.set(userRef(uid), { settings, updatedAt: serverTimestamp() }, { merge: true }));
  }

  COLLECTIONS.forEach(name => {
    const docs = toDocs(state, name);
    const previous = syncedHashes[name] || {};
    docs.forEach((data, key) => {
      if (previous[key] !== current[name][key]) {
        ops.push(batch => batch.set(doc(db, 'users', uid, name, key), data));
      }
    });
    Object.keys(previous).forEach(key => {
      if (!docs.has(key)) {
        ops.push(batch => batch.delete(doc(db, 'users', uid, name, key)));
      }
    });
  });

  setSyncedHashes(uid, current);
  if (ops.length === 0) return Promise.resolve();

  setStatus('syncing');
  // Firestore applies batches to its offline cache immediately and queues them for
  // the server, so the returned promise only settles once the server acknowledges.
  return commitChunks(ops)
    .then(() => {
      if (activeUid === uid) setStatus(navigator.onLine ? 'synced' : 'offline');
    })
    .catch(err => {
      console.error('[MedTrack sync] Push failed', err);
      if (activeUid === uid) setStatus('error', friendlyError(err));
    });
}

function schedulePush() {
  if (pushScheduled || !activeUid) return;
  pushScheduled = true;
  queueMicrotask(() => {
    pushScheduled = false;
    const state = bridge()?.getState();
    if (state) pushState(state);
  });
}

async function fetchRemoteState(uid) {
  const [mainSnap, ...collectionSnaps] = await Promise.all([
    getDoc(userRef(uid)),
    ...COLLECTIONS.map(name => getDocs(collection(db, 'users', uid, name)))
  ]);
  const collections = {};
  COLLECTIONS.forEach((name, i) => {
    collections[name] = collectionSnaps[i].docs.map(d => d.data());
  });
  const hasSettings = mainSnap.exists() && mainSnap.data().settings;
  return {
    hasSettings: Boolean(hasSettings),
    state: assembleState(hasSettings ? mainSnap.data().settings : {}, collections)
  };
}

function mergeStates(localState, remote) {
  const merged = { ...localState, ...(remote.hasSettings ? pickSettings(remote.state) : {}) };
  COLLECTIONS.forEach(name => {
    const remoteItems = remote.state[name] || [];
    const remoteIds = new Set(remoteItems.map(item => item.id));
    const localOnly = (localState[name] || []).filter(item => item && !remoteIds.has(item.id));
    merged[name] = name === 'history'
      ? [...localOnly, ...remoteItems].sort((a, b) => String(b.id).localeCompare(String(a.id)))
      : [...remoteItems, ...localOnly];
  });
  if (remote.hasSettings) {
    merged.streak = Math.max(Number(localState.streak) || 0, Number(remote.state.streak) || 0);
  }
  return merged;
}

function applyRemote(state) {
  const app = bridge();
  if (!app || !activeUid) return;
  setSyncedHashes(activeUid, computeHashes(state));
  const local = app.getState();
  const changed = stableStringify({ ...pickSettings(local), ...pick(local) }) !==
    stableStringify({ ...pickSettings(state), ...pick(state) });
  if (changed) app.applyRemoteState({ ...local, ...state });
}

function pick(state) {
  const out = {};
  COLLECTIONS.forEach(name => { out[name] = state[name] || []; });
  return out;
}

function listen(uid) {
  remoteParts = { settings: undefined };
  COLLECTIONS.forEach(name => { remoteParts[name] = undefined; });

  const onPart = () => {
    if (activeUid !== uid) return;
    const ready = remoteParts.settings !== undefined && COLLECTIONS.every(name => remoteParts[name] !== undefined);
    if (!ready) return;
    applyRemote(assembleState(remoteParts.settings || {}, remoteParts));
  };

  const onError = err => {
    console.error('[MedTrack sync] Listener error', err);
    setStatus('error', friendlyError(err));
  };

  unsubscribers.push(onSnapshot(userRef(uid), { includeMetadataChanges: true }, snap => {
    remoteParts.settings = snap.exists() ? (snap.data().settings || {}) : {};
    if (!snap.metadata.hasPendingWrites) {
      setStatus(snap.metadata.fromCache && !navigator.onLine ? 'offline' : 'synced');
    }
    onPart();
  }, onError));

  COLLECTIONS.forEach(name => {
    unsubscribers.push(onSnapshot(collection(db, 'users', uid, name), snap => {
      remoteParts[name] = snap.docs.map(d => d.data());
      onPart();
    }, onError));
  });
}

function stopListening() {
  unsubscribers.forEach(unsub => unsub());
  unsubscribers = [];
  remoteParts = null;
}

async function startSync(user) {
  const uid = user.uid;
  activeUid = uid;
  setStatus('syncing');
  const app = bridge();
  const meta = loadMeta();

  try {
    if (meta && meta.uid === uid && meta.hashes) {
      // Returning device: send any edits made while sync was not running, then follow Firestore.
      syncedHashes = meta.hashes;
      pushState(app.getState());
    } else {
      // First sign-in on this device: combine this device's data with the account's data.
      const remote = await fetchRemoteState(uid);
      if (activeUid !== uid) return;
      setSyncedHashes(uid, computeHashes(remote.state));
      const merged = mergeStates(app.getState(), remote);
      app.applyRemoteState(merged);
      pushState(merged);
    }
    if (activeUid === uid) listen(uid);
  } catch (err) {
    console.error('[MedTrack sync] Start failed', err);
    if (activeUid === uid) setStatus('error', friendlyError(err));
  }
}

function stopSync() {
  stopListening();
  activeUid = null;
  syncedHashes = null;
}

// ---------- Auth ----------

function isStandalonePwa() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

async function signIn() {
  if (!auth) return;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  setStatus('syncing', 'Opening Google sign-in...');
  try {
    if (isStandalonePwa()) {
      await signInWithRedirect(auth, provider);
      return;
    }
    await signInWithPopup(auth, provider);
  } catch (err) {
    if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
      return;
    }
    if (err?.code === 'auth/popup-closed-by-user' || err?.code === 'auth/cancelled-popup-request') {
      setStatus('off');
      return;
    }
    console.error('[MedTrack sync] Sign-in failed', err);
    setStatus('error', friendlyError(err));
  }
}

async function signOutUser() {
  if (!auth) return;
  stopSync();
  saveMeta(null);
  await signOut(auth);
  bridge()?.toast('Signed out. Your data stays on this device.');
}

function friendlyError(err) {
  const code = err?.code || '';
  if (code === 'permission-denied') return 'Cloud access denied. Check your Firestore security rules.';
  if (code === 'auth/unauthorized-domain') return 'This domain is not authorized in Firebase Authentication settings.';
  if (code === 'auth/network-request-failed' || code === 'unavailable') return 'Network unavailable. Changes are saved and will sync later.';
  return 'Sync problem. Your data is safe on this device.';
}

// ---------- UI ----------

const STATUS_COPY = {
  unconfigured: { label: 'Sync', dot: 'bg-stone-300', title: 'Cloud sync is not configured' },
  off: { label: 'Sync', dot: 'bg-stone-300', title: 'Sign in to sync across devices' },
  syncing: { label: 'Syncing', dot: 'bg-amber-400', title: 'Syncing your data...' },
  synced: { label: 'Synced', dot: 'bg-teal-500', title: 'All changes synced' },
  offline: { label: 'Offline', dot: 'bg-stone-400', title: 'Offline. Changes will sync when you reconnect.' },
  error: { label: 'Sync', dot: 'bg-red-500', title: 'Sync problem' }
};

function setStatus(status, message = '') {
  ui.status = status;
  ui.message = message;
  render();
}

function render() {
  const copy = STATUS_COPY[ui.status] || STATUS_COPY.off;
  const label = document.getElementById('syncStatusLabel');
  const dot = document.getElementById('syncStatusDot');
  const btn = document.getElementById('syncOpenBtn');
  if (label) label.textContent = ui.user ? copy.label : 'Sync';
  if (dot) dot.className = `inline-block w-2 h-2 rounded-full ${ui.user || ui.status === 'error' ? copy.dot : 'bg-stone-300'}`;
  if (btn) btn.title = copy.title;

  const signedOutView = document.getElementById('syncSignedOut');
  const signedInView = document.getElementById('syncSignedIn');
  const unconfiguredView = document.getElementById('syncUnconfigured');
  if (!signedOutView || !signedInView || !unconfiguredView) return;

  unconfiguredView.classList.toggle('hidden', isConfigured);
  signedOutView.classList.toggle('hidden', !isConfigured || Boolean(ui.user));
  signedInView.classList.toggle('hidden', !ui.user);

  if (ui.user) {
    document.getElementById('syncUserName').textContent = ui.user.displayName || 'Signed in';
    document.getElementById('syncUserEmail').textContent = ui.user.email || '';
    const avatar = document.getElementById('syncUserAvatar');
    if (ui.user.photoURL) {
      avatar.src = ui.user.photoURL;
      avatar.classList.remove('hidden');
    } else {
      avatar.classList.add('hidden');
    }
    document.getElementById('syncStateText').textContent = ui.message || copy.title;
  }

  const errorBox = document.getElementById('syncErrorText');
  if (errorBox) {
    const showError = ui.status === 'error' && !ui.user && ui.message;
    errorBox.textContent = showError ? ui.message : '';
    errorBox.classList.toggle('hidden', !showError);
  }
}

function bindUi() {
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-sync-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-sync-action');
    if (action === 'sign-in') signIn();
    if (action === 'sign-out') signOutUser();
    if (action === 'sync-now') {
      const state = bridge()?.getState();
      if (state) pushState(state);
    }
  });

  window.addEventListener('medtrack:state-saved', schedulePush);
  window.addEventListener('online', () => { if (ui.user) setStatus('synced'); });
  window.addEventListener('offline', () => { if (ui.user) setStatus('offline'); });
}

// ---------- Boot ----------

function boot() {
  bindUi();
  if (!isConfigured) {
    setStatus('unconfigured');
    return;
  }

  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  setPersistence(auth, browserLocalPersistence).catch(() => {});

  try {
    db = initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  } catch (err) {
    // IndexedDB can be unavailable (private browsing, sandboxed iframes); fall back to memory cache.
    db = getFirestore(app);
  }

  getRedirectResult(auth).catch(err => {
    if (err) {
      console.error('[MedTrack sync] Redirect sign-in failed', err);
      setStatus('error', friendlyError(err));
    }
  });

  onAuthStateChanged(auth, user => {
    ui.user = user;
    if (user) {
      startSync(user);
    } else {
      stopSync();
      setStatus('off');
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
