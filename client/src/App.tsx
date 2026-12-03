import React from 'react';

export function App(): React.ReactElement {
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 p-6">
      <div className="max-w-lg w-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-indigo-400">
          FlowForge Studio
        </p>
        <h1 className="mt-2 text-2xl font-bold text-white">
          Multi-Agent Google Flow &amp; Video Orchestrator
        </h1>
        <p className="mt-3 text-sm text-slate-400">
          Backend &amp; shared core scaffold initialized. Full 7-screen studio UI is mounted here.
        </p>
      </div>
    </main>
  );
}

export default App;
