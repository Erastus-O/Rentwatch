import { createRoot } from 'react-dom/client';
import '@nokgridcore/ui/styles.css';
import '../theme.css';
import './site.css';
import Site from './Site.jsx';

createRoot(document.getElementById('root')).render(<Site />);
