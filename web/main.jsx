import { createRoot } from 'react-dom/client';
import '@nokgridcore/ui/styles.css';
import './theme.css';
import './app.css';
import { App } from './App.jsx';

createRoot(document.getElementById('root')).render(<App />);
