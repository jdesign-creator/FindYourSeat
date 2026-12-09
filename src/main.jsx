import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

createRoot(document.getElementById('root')).render(
  <BrowserRouter basename={import.meta.env.BASE_URL}>
    <div style={{ padding: '40px', color: 'gold' }}>
      <h1>React Router Test</h1>
    </div>
  </BrowserRouter>
);
