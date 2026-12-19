// Entry for the self-contained browser demo: start the in-page server, then the normal client.
import { createRoot } from 'react-dom/client';
import '@nokgridcore/ui/styles.css';
import '../theme.css';
import '../app.css';
import { startDemoServer } from './server.js';
import { App } from '../App.jsx';

startDemoServer().then(
  () => createRoot(document.getElementById('root')).render(<App />),
  e => { document.getElementById('root').textContent = 'The demo could not start: ' + e.message; console.error(e); },
);
