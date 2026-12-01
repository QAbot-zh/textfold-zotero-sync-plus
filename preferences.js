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
    const chipNames = row => [...row.querySelectorAll('[data-keyword]')].map(chip => chip.dataset.keyword);
    const values = () => [...rules.children].map(row => [
      [...chipNames(row), row.querySelector('input[type="text"]').value].filter(Boolean).join(', '),
      row.querySelector('input:checked').value,
    ]);
    const saved = () => service.core.colorRuleRows(service.config);
    const savedDefault = () => service.config.defaultColor || service.core.colors.purple;
    const defaultColor = () => get('default-palette').querySelector('input:checked').value;
    const refreshRules = () => {
      const dirty = defaultColor() !== savedDefault() || JSON.stringify(values()) !== JSON.stringify(saved());
      get('empty').hidden = !!rules.children.length;
      get('save').disabled = !dirty || saving;
      get('reset').disabled = !dirty || saving;
      get('add').disabled = saving;
      for (const control of rules.querySelectorAll('input, button')) control.disabled = saving;
      for (const control of get('default-palette').querySelectorAll('input')) control.disabled = saving;
    };
    const message = (id, value, error = false) => {
      get(id).dataset.error = String(error);
      get(id).textContent = value;
    };
    const showReport = report => {
      if (report.status === 'ok') {
        message('sync-status', t('checked', report.results.length));
      } else if (report.status === 'attention' || report.status === 'busy') {
        message('sync-status', t(report.status));
      }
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
    const palette = (color, label) => {
      const group = make('div');
      group.className = 'tfz-color';
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', label);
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
      return group;
    };
    const keywordEditor = keywords => {
      const editor = make('div');
      editor.className = 'tfz-keywords';
      const input = make('input');
      input.type = 'text';
      input.placeholder = t('exampleTag');
      input.setAttribute('aria-label', t('hashtag'));
      editor.append(input);
      const addChip = name => {
        const chip = make('span');
        chip.className = 'tfz-chip';
        chip.dataset.keyword = name;
        const label = make('span');
        label.textContent = name;
        const remove = make('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.title = t('removeKeyword',name);
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => {
          chip.remove();
          input.focus();
          inputChanged();
        });
        chip.append(label, remove);
        editor.insertBefore(chip,input);
      };
      const commit = () => {
        if (!input.value.trim()) return;
        try {
          const names = service.core.validatedRuleKeywords(input.value);
          const existing = new Set([...rules.querySelectorAll('[data-keyword]')].map(chip => chip.dataset.keyword));
          for (const name of names) {
            if (existing.has(name)) throw new Error(t('duplicateTag',name));
            existing.add(name);
          }
          names.forEach(addChip);
          input.value = '';
          inputChanged();
        } catch (error) { message('rule-status', error.message, true); }
      };
      service.core.ruleKeywords(keywords).forEach(addChip);
      input.addEventListener('input', inputChanged);
      input.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          commit();
        } else if (event.key === 'Backspace' && !input.value) {
          editor.querySelector('[data-keyword]:last-of-type button')?.focus();
        }
      });
      input.addEventListener('paste', event => {
        const text = event.clipboardData?.getData('text/plain');
        if (!text || service.core.ruleKeywords(text).length < 2) return;
        event.preventDefault();
        input.setRangeText(text.replace(/[\r\n]+/g,' '),input.selectionStart,input.selectionEnd,'end');
        inputChanged();
        commit();
      });
      input.addEventListener('blur', commit);
      editor.addEventListener('click', event => { if (event.target === editor) input.focus(); });
      return editor;
    };
    const addRow = (tag = '', color = '#ffd400', focus = false) => {
      const row = make('div');
      row.className = 'tfz-rule';
      const editor = keywordEditor(tag);
      row.style.setProperty('--tfz-rule-color',color);
      const swatches = palette(color, t('palette'));
      swatches.addEventListener('change', event => row.style.setProperty('--tfz-rule-color',event.target.value));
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
      row.append(editor, swatches, remove);
      rules.append(row);
      if (focus) editor.querySelector('input').focus();
    };
    const load = () => {
      get('default-palette').querySelector('.tfz-color')?.remove();
      get('default-palette').append(palette(savedDefault(), t('defaultColor')));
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
        const report = await service.saveCodeColors(values(), defaultColor());
        load();
        const review = report.status === 'attention' || report.status === 'waiting-for-textfold';
        message('rule-status', review ? t('savedReview') : t('saved'));
      } catch (error) { message('rule-status', error.message, true); }
      finally { saving = false; refreshRules(); refresh(); }
    });
    get('sync').addEventListener('click', () => run(async () => {
      message('sync-status', t('transferring'));
      const report = await service.sync({manual:true});
      showReport(report);
    }));
    get('auto').addEventListener('change', event => {
      const enabled = event.target.checked;
      void run(() => service.enabled(enabled));
    });
    get('choose').addEventListener('click', () => run(() => service.chooseLibrary(window)));
    get('default').addEventListener('click', () => run(() => service.saveLibraryRoot(null)));
    root.addEventListener('showing', () => { refresh(); showReport(service.report); });
    load();
    refresh();
    showReport(service.report);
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
