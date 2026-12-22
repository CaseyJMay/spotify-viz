import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource-variable/geist/wght.css';
import './index.css';
import App from './App';
import { startLinkPublisher } from './native/link';
import { startScreenFeed } from './native/screenFeed';
import { startCast } from './native/cast';

startLinkPublisher();
startScreenFeed();
startCast();

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
