// Platzhalter für Phase 1: zeigt nur, ob die API antwortet. Wird in Phase 2 durch die React-App ersetzt.
import { formatNumber } from '../shared/format';

const status = document.getElementById('status');

async function check(): Promise<void> {
  if (!status) return;
  try {
    const res = await fetch('/api/items');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { items: unknown[] };
    status.textContent = `API erreichbar: ${formatNumber(data.items.length)} Teile im Inventar.`;
  } catch (err) {
    status.textContent = `API nicht erreichbar (${err instanceof Error ? err.message : String(err)}).`;
  }
}

void check();
