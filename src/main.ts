import { mount } from 'svelte';
import App from './App.svelte';
import { startOffline } from './lib/offline.svelte';
import { setLang } from './lib/i18n';
import { loadSettings } from './lib/settings';
import { emptyDoc } from './lib/circuit';
import { starter } from './lib/examples';
import { restoreAutosave } from './lib/files';
import './app.css';

// The texts of the language are loaded first, so the page never shows in English for a moment.
await setLang(loadSettings().lang);
// The first circuit is fetched only when it is needed: not with a link or a project kept from the last visit.
const first = location.hash.length > 1 || restoreAutosave() ? emptyDoc() : await starter();
mount(App, { target: document.getElementById('app')!, props: { first } });
startOffline();
