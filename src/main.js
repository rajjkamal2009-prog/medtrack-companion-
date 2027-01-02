const app = document.querySelector('#app');

app.innerHTML = `
  <style>
    :root {
      color: #183153;
      background: #f4f7fb;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
    }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; }
    .shell { max-width: 960px; margin: 0 auto; padding: 32px 20px 48px; }
    .topbar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 28px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-mark { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; background: #2457d6; color: white; font-size: 26px; font-weight: 700; }
    .brand h1 { margin: 0; font-size: 22px; }
    .brand p { margin: 2px 0 0; color: #73829a; font-size: 13px; }
    .date { color: #73829a; font-size: 14px; }
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    .card { background: white; border: 1px solid #e5eaf2; border-radius: 18px; padding: 20px; box-shadow: 0 8px 30px rgba(27, 52, 95, 0.06); }
    .card h2 { margin: 0 0 8px; font-size: 16px; }
    .card p { margin: 0; color: #73829a; font-size: 14px; line-height: 1.5; }
    .metric { margin-top: 14px; font-size: 28px; font-weight: 750; }
    .wide { grid-column: span 2; }
    .empty { min-height: 170px; display: grid; place-items: center; text-align: center; color: #73829a; border: 2px dashed #dde5ef; border-radius: 14px; }
    button, [role="tab"] { border: 0; border-radius: 10px; background: #173b8f; color: #fff; padding: 11px 16px; font-weight: 700; cursor: pointer; }
    button:hover, [role="tab"]:hover { background: #102f73; }
    button:focus-visible, [role="tab"]:focus-visible { outline: 3px solid #183153; outline-offset: 3px; }
    @media (max-width: 720px) {
      .grid { grid-template-columns: 1fr; }
      .wide { grid-column: auto; }
      .date { display: none; }
    }
  </style>
  <main class="shell">
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark">+</div>
        <div>
          <select id="language-select" aria-label="Select Language"><option value="en">English</option><option value="hi">हिन्दी</option><option value="raj">राजस्थानी</option><option value="ml">മലയാളം</option><option value="te">తెలుగు</option><option value="ta">தமிழ்</option><option value="fr">Français</option><option value="ja">日本語</option><option value="ru">Русский</option></select>
          <p>Your daily medication companion</p>
        </div>
      </div>
      <div class="date">${new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}</div>
    </header>
    <section class="grid">
      <article class="card">
        <h2>Today's progress</h2>
        <p>Medications taken</p>
        <div class="metric">0 / 0</div>
      </article>
      <article class="card">
        <h2>Next reminder</h2>
        <p>No medications scheduled</p>
        <div class="metric">--:--</div>
      </article>
      <article class="card">
        <h2>Streak</h2>
        <p>Keep your schedule on track</p>
        <div class="metric">0 days</div>
      </article>
      <article class="card wide">
        <h2>Medication schedule</h2>
        <div class="empty">
          <div>
            <p>No medications added yet</p>
            <button class="button" id="add-medication" type="button">Add medication</button>
          </div>
        </div>
      </article>
      <article class="card">
        <h2>Health note</h2>
        <p>Stay consistent and take medications as directed by your healthcare provider.</p>
      </article>
    </section>
  </main>
`;

document.querySelector('#add-medication')?.addEventListener('click', () => {
  alert('Medication setup is ready to be added.');
});

document.getElementById('language-select')?.addEventListener('change', (event) => {
  console.log('Language Selected:', event.target.value);
});

