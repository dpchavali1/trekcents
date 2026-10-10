export async function shareCsv(csv: string, sample: boolean) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = `MoniSplit-${sample ? 'SAMPLE' : 'PARTIAL'}-${Date.now()}.csv`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
