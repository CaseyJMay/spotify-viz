import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);

if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('__spectrumBench')) {
  void import('./VisualizerBench').then(({ default: VisualizerBench }) => {
    root.render(<VisualizerBench />);
  });
} else {
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
