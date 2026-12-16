import type { Complex } from '@lab/core';
import { useEffect, useRef } from 'react';
import { mountSmithChart } from '../../smith-chart';

export function SmithChart({ interactive, measured }: { interactive: boolean; measured: Complex | null }) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof mountSmithChart>>();
  useEffect(() => {
    if (!host.current) return;
    const mounted = mountSmithChart(host.current, interactive);
    chart.current = mounted;
    return () => {
      mounted.dispose();
      chart.current = undefined;
    };
  }, [interactive]);
  useEffect(() => {
    chart.current?.showMeasured(measured);
  }, [interactive, measured]);
  return <div ref={host} />;
}
