import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initVesoFx} from './lib/vesoFx.ts';

initVesoFx();
createRoot(document.getElementById('root')!).render(<App />);
