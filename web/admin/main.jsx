import { createRoot } from 'react-dom/client';
import '@nokgridcore/ui/styles.css';
import '../theme.css';
import './admin.css';
import Admin from './Admin.jsx';

createRoot(document.getElementById('root')).render(<Admin />);
