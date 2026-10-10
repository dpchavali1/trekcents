import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
export async function shareCsv(csv: string, sample: boolean) {
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, `MoniSplit-${sample ? 'SAMPLE' : 'PARTIAL'}-${Date.now()}.csv`);
  file.create(); file.write(csv);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
  // OS-managed cache survives long enough for the receiving application.
}
