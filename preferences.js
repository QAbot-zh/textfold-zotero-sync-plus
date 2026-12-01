(() => {
  const init = root => {
    const service = Zotero.TextFoldZoteroSync;
    const {text: t, savedReason, locale} = service.l10n;
    for (const node of root.querySelectorAll('[data-tfz-text]')) {
      node.textContent = t(node.dataset.tfzText);
    }
    const get = id => root.querySelector('#tfz-' + id);
    const make = name => document.createElementNS('http://www.w3.org/1999/xhtml', name);
    const rules = get('rules');
    let saving = false;
    let working = false;
    let rowID = 0;
    const values = () => [...rules.children].map(row => [
      row.querySelector('input[type="text"]').value,
      row.querySelector('input:checked').value,
    ]);
    const saved = () => Object.entries(service.config.codeColors || {});
    const refreshRules = () => {
      const dirty = JSON.stringify(values()) !== JSON.stringify(saved());
      get('empty').hidden = !!rules.children.length;
      get('save').disabled = !dirty || saving;
      get('reset').disabled = !dirty || saving;
      get('add').disabled = saving;
      for (const control of rules.querySelectorAll('input, button')) control.disabled = saving;
    };
    const message = (id, value, error = false) => {
      get(id).dataset.error = String(error);
      get(id).textContent = value;
    };
    const refresh = () => {
      const entries = Object.values(service.state.entries);
      get('annotations').textContent = entries.filter(entry => entry.kind === 'annotation').length;
      get('notes').textContent = entries.filter(entry => entry.kind === 'note').length;
      get('auto').checked = !!service.config.enabled;
      get('folder').textContent = service.libraryRoot || t('noFolder');
      get('default').disabled = working || !service.config.libraryRoot;
      for (const id of ['sync', 'auto', 'choose']) get(id).disabled = working;
      const report = service.report;
      get('time').textContent = report.time ? new Date(report.time).toLocaleString(locale) : '–';
      const messages = [
        ...Object.values(service.state.issues).map(issue => issue.title + ' – ' + savedReason(issue.reason)),
        ...(report.errors || []).map(issue => issue.paper + ' – ' + issue.error),
      ];
      get('issues').hidden = !messages.length;
      get('issues-title').textContent = t('issueCount', messages.length);
      get('issues-list').replaceChildren(...messages.map(value => {
        const item = make('li');
        item.textContent = value;
        return item;
      }));
      if (report.status === 'waiting-for-textfold') message('sync-status', t('missingData'), true);
    };
    const inputChanged = () => { message('rule-status', ''); refreshRules(); };
    const addRow = (tag = '', color = '#ffd400', focus = false) => {
      const row = make('div');
      row.className = 'tfz-rule';
      const input = make('input');
      input.type = 'text';
      input.value = tag;
      input.placeholder = t('exampleTag');
      input.setAttribute('aria-label', t('hashtag'));
      input.addEventListener('input', inputChanged);
      const group = make('div');
      group.className = 'tfz-color';
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', t('palette'));
      const name = 'tfz-color-' + ++rowID;
      for (const [key, hex] of Object.entries(service.core.colors)) {
        const swatch = make('input');
        swatch.type = 'radio';
        swatch.name = name;
        swatch.value = hex;
        swatch.checked = hex === color;
        swatch.title = t(key);
        swatch.setAttribute('aria-label', t(key));
        swatch.style.setProperty('--tfz-swatch', hex);
        swatch.addEventListener('change', inputChanged);
        group.append(swatch);
      }
      const remove = make('button');
      remove.type = 'button';
      remove.textContent = t('remove');
      remove.className = 'tfz-quiet';
      remove.addEventListener('click', () => {
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        inputChanged();
        (next?.querySelector('input') || get('add')).focus();
      });
      row.append(input, group, remove);
      rules.append(row);
      if (focus) input.focus();
    };
    const load = () => {
      rules.replaceChildren();
      for (const [tag, color] of saved()) addRow(tag, color);
      refreshRules();
    };
    const run = async callback => {
      working = true;
      message('sync-status', '');
      refresh();
      try { await callback(); }
      catch (error) { message('sync-status', error.message, true); }
      finally { working = false; refresh(); }
    };
    get('add').addEventListener('click', () => { addRow('', '#ffd400', true); inputChanged(); });
    get('reset').addEventListener('click', () => { load(); message('rule-status', ''); });
    get('save').addEventListener('click', async () => {
      saving = true;
      message('rule-status', t('saving'));
      refreshRules();
      try {
        const report = await service.saveCodeColors(values());
        load();
        const review = report.status === 'attention' || report.status === 'waiting-for-textfold';
        message('rule-status', review ? t('savedReview') : t('saved'));
      } catch (error) { message('rule-status', error.message, true); }
      finally { saving = false; refreshRules(); refresh(); }
    });
    get('sync').addEventListener('click', () => run(async () => {
      message('sync-status', t('transferring'));
      const report = await service.sync({manual:true});
      const labels = {ok:t('checked'), attention:t('attention'), busy:t('busy')};
      message('sync-status', labels[report.status] || '');
    }));
    get('auto').addEventListener('change', event => {
      const enabled = event.target.checked;
      void run(() => service.enabled(enabled));
    });
    get('choose').addEventListener('click', () => run(() => service.chooseLibrary(window)));
    get('default').addEventListener('click', () => run(() => service.saveLibraryRoot(null)));
    root.addEventListener('showing', refresh);
    load();
    refresh();
  };

  // Zotero loads the script before it inserts the pane fragment.
  const attach = () => {
    const root = document.getElementById('tfz-preferences');
    if (!root) return;
    observer.disconnect();
    init(root);
  };
  const observer = new MutationObserver(attach);
  observer.observe(document.documentElement, {childList:true, subtree:true});
  attach();
})();
