import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:levago/main.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

void main() {
  test('apenas capture abre a câmara, mesmo com os mesmos tipos de imagem', () {
    for (final mode in [FileSelectorMode.open, FileSelectorMode.openMultiple]) {
      FileSelectorParams params(List<String> types, {bool capture = false}) =>
          FileSelectorParams(isCaptureEnabled: capture, acceptTypes: types, mode: mode);
      expect(photoSource(params(['image/*'])), ImageSource.gallery);
      expect(photoSource(params(['image/*'], capture: true)), ImageSource.camera);
      expect(photoSource(params(['image/*', 'application/pdf'])), isNull);
      expect(photoSource(params([])), isNull);
      expect(photoSource(params([''])), isNull);
    }
  });
}
