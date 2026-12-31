import { mount } from 'svelte';
import App from './App.svelte';
import { startOffline } from './lib/offline.svelte';
import { setLang } from './lib/i18n';
import { loadSettings } from './lib/settings';
import './app.css';

// The texts of the language are loaded first, so the page never shows in English for a moment.
await setLang(loadSettings().lang);
mount(App, { target: document.getElementById('app')! });
startOffline();
