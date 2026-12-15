import { escapeHtml } from './markup';

interface ExperimentEntry {
  id: string;
  title: string;
  description: string;
  manualPages?: string;
  mount: (panel: HTMLElement) => void | Promise<void>;
}

/** Lazily mount each panel once so returning to the catalogue preserves the working bench. */
export function mountExperimentList(root: HTMLElement, entries: readonly ExperimentEntry[]): void {
  root.innerHTML = `<main class="experiment-catalog">
    <header><h1 tabindex="-1">Microwave virtual lab</h1><p>Choose an experiment to open its bench and step-by-step procedure.</p></header>
    <ol class="experiment-options" aria-label="Experiments">${entries.map((entry) => `<li>
      <button class="experiment-card" data-experiment="${entry.id}">
        <span class="experiment-source">${entry.manualPages ? `Manual pages ${escapeHtml(entry.manualPages)}` : 'Supplementary experiment'}</span>
        <strong>${escapeHtml(entry.title)}</strong><span>${escapeHtml(entry.description)}</span><span class="experiment-link">Open experiment <span aria-hidden="true">→</span></span>
      </button></li>`).join('')}</ol>
  </main>`;
  const catalogue = root.querySelector<HTMLElement>('.experiment-catalog');
  if (!catalogue) return;
  const panels = new Map<string, HTMLElement>();

  const open = (entry: ExperimentEntry, button: HTMLButtonElement): void => {
    catalogue.hidden = true;
    const cached = panels.get(entry.id);
    if (cached) {
      cached.hidden = false;
      window.scrollTo(0, 0);
      (cached.querySelector('h1') ?? cached.querySelector('button'))?.focus();
      return;
    }
    const pane = document.createElement('div');
    pane.className = 'experiment-pane';
    pane.dataset['experimentPanel'] = entry.id;
    const navigation = document.createElement('nav');
    navigation.className = 'experiment-nav';
    navigation.setAttribute('aria-label', 'Experiment navigation');
    const back = document.createElement('button');
    back.type = 'button';
    back.dataset['action'] = 'all-experiments';
    back.textContent = '← All experiments';
    back.addEventListener('click', () => {
      pane.hidden = true;
      catalogue.hidden = false;
      button.focus();
    });
    navigation.append(back);
    const content = document.createElement('div');
    pane.append(navigation, content);
    panels.set(entry.id, pane);
    root.append(pane);
    window.scrollTo(0, 0);
    back.focus();

    async function load(): Promise<void> {
      content.textContent = 'Opening experiment…';
      try {
        await entry.mount(content);
        const heading = content.querySelector('h1');
        if (heading) {
          heading.tabIndex = -1;
          if (!pane.hidden) heading.focus();
        }
      } catch (error) {
        const message = document.createElement('p');
        message.setAttribute('role', 'status');
        message.textContent = error instanceof Error ? error.message : 'The experiment could not be opened.';
        const retry = document.createElement('button');
        retry.textContent = 'Try again';
        retry.addEventListener('click', () => { void load(); }, { once: true });
        content.replaceChildren(message, retry);
        if (!pane.hidden) retry.focus();
      }
    }
    void load();
  };

  for (const entry of entries) {
    const button = catalogue.querySelector<HTMLButtonElement>(`[data-experiment="${entry.id}"]`);
    button?.addEventListener('click', () => open(entry, button));
  }
}
