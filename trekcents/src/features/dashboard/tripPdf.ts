import { Directory, File, Paths } from 'expo-file-system';

// Renders the trip summary HTML to a PDF with the OS print engine and opens the share sheet. expo-print is loaded on
// use so screens (and their tests) don't need the native module until someone asks for a PDF.
export async function shareTripPdf(html: string) {
  const [Print, Sharing] = await Promise.all([import('expo-print'), import('expo-sharing')]);
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  clearTripPdfs(); // keep at most the newest report: earlier ones have been handed to the share sheet already
  const { uri } = await Print.printToFileAsync({ html });
  // Not deleted after sharing: on Android shareAsync settles before the receiving app has read the file.
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}

/**
 * Account switch / deletion: a group report PDF (names, balances, payments) must not stay on the phone for the next
 * account. expo-print writes every PDF to `<cache>/Print/<uuid>.pdf` on both iOS and Android. Best effort.
 */
export function clearTripPdfs(): void {
  try {
    const dir = new Directory(Paths.cache, 'Print');
    if (!dir.exists) return;
    for (const f of dir.list()) {
      if (f instanceof File && f.name.endsWith('.pdf')) {
        try { f.delete(); } catch { /* already gone */ }
      }
    }
  } catch {
    // Cache folder unreadable; the OS may purge it anyway.
  }
}
