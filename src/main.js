import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import './styles/tokens.css';
import './vendor/enigma/bundle.css';
import './styles/app.css';
/* Enigma Quiet UI registers window.EnigmaDS; it must load before the shell reads it. */
import './vendor/enigma/bundle.js';
import { boot } from './shell.js';

boot();
