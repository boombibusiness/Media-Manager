import React, { useEffect, useRef } from 'react';
import { useAppStore } from '../../store/useAppStore';

export const OutputPanel: React.FC = () => {
  const isOutputOpen = useAppStore((s) => s.isOutputOpen);
  const toggleOutput = useAppStore((s) => s.toggleOutput);
  const progress = useAppStore((s) => s.progress);
  const logLines = useAppStore((s) => s.logLines);
  const logBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logLines]);

  return (
    <div id="outputPanel" className={isOutputOpen ? 'open' : ''}>
      <div id="outputTab" onClick={() => toggleOutput()} title="Toggle Output Log">
        OUTPUT
      </div>
      <h3 style={{ padding: '20px 20px 0 20px', fontSize: '12px', color: '#aec6cf' }}>
        Live Output
      </h3>
      <div className="progress-container">
        <div id="progressBar" style={{ width: `${progress}%` }} />
      </div>
      <div id="statusLog" ref={logBoxRef}>
        {logLines.map((line) => {
          const cls =
            line.type === 'error'
              ? 'log-error'
              : line.type === 'success'
                ? 'log-success'
                : line.type === 'warn'
                  ? 'log-warn'
                  : '';
          return (
            <div key={line.id} className={cls}>
              {`> ${line.message}`}
            </div>
          );
        })}
      </div>
    </div>
  );
};
