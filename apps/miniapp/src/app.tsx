// Entry point Zalo Mini App.
import { createRoot } from 'react-dom/client';
import 'zmp-ui/zaui.css';
import './css/zaui-bridge.css';
import './css/fonts-mini.css';
import '@tubutree/design-tokens/src/tokens.css';
import './css/tokens.css';
import MyApp from './components/app';
import { startMiniVitals } from './lib/vitals/mini-vitals';
import { installPreactParity } from './preact-parity';

installPreactParity(document);
startMiniVitals();

const root = createRoot(document.getElementById('app') as HTMLElement);
root.render(<MyApp />);
