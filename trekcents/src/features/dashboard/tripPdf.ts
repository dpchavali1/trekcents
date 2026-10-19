// Renders the trip summary HTML to a PDF with the OS print engine and opens the share sheet. expo-print is loaded on
// use so screens (and their tests) don't need the native module until someone asks for a PDF.
export async function shareTripPdf(html: string) {
  const [Print, Sharing] = await Promise.all([import('expo-print'), import('expo-sharing')]);
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const { uri } = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}
