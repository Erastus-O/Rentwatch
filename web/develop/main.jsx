import { createRoot } from 'react-dom/client';
import '@nokgridcore/ui/styles.css';
import '../theme.css';
import '../admin/admin.css';
import './develop.css';
import Develop from './Develop.jsx';

createRoot(document.getElementById('root')).render(<Develop />);
