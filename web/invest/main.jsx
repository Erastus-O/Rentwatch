import { createRoot } from 'react-dom/client';
import '@nokgridcore/ui/styles.css';
import '../theme.css';
import '../admin/admin.css';
import '../develop/develop.css';
import './invest.css';
import Invest from './Invest.jsx';

createRoot(document.getElementById('root')).render(<Invest />);
