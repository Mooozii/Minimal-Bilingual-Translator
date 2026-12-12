const pendingWrites: Array<() => void> = [];
let rafScheduled = false;

export function scheduleDomWrite(task: () => void): void {
  pendingWrites.push(task);
  if (rafScheduled) return;
  rafScheduled = true;
  requestAnimationFrame(() => {
    rafScheduled = false;
    const batch = pendingWrites.splice(0, pendingWrites.length);
    for (let i = 0; i < batch.length; i++) {
      batch[i]();
    }
  });
}
