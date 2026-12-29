// LevaGo para Android: abre o site oficial (Cliente, Estafeta e Admin) num ecrã próprio,
// com as cores da marca, envio de documentos e ecrã sem rede. A app não mostra mapas.
import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

const navy = Color(0xFF0D2A4F);
const orange = Color(0xFFF26A12);

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: navy,
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: Colors.white,
    systemNavigationBarIconBrightness: Brightness.dark,
  ));
  runApp(const LevaGoApp());
}

class LevaGoApp extends StatelessWidget {
  const LevaGoApp({super.key});

  /// Site publicado. Cliente, Estafeta e Admin estão no mesmo endereço.
  /// «app=android» diz ao site que está dentro da app (sem mapas).
  static const siteUrl = 'https://levago.pages.dev/?app=android';
  static const ownHosts = {'levago.pages.dev'};

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'LevaGo',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: orange, primary: orange, secondary: navy),
        useMaterial3: true,
      ),
      home: const SiteScreen(),
    );
  }
}

// O WebView indica a câmara com capture. Não pedir acesso a toda a biblioteca.
ImageSource? photoSource(FileSelectorParams params) {
  final types = params.acceptTypes.map((t) => t.trim().toLowerCase()).where((t) => t.isNotEmpty);
  if (types.isEmpty || !types.every((t) => t.startsWith('image/'))) return null;
  return params.isCaptureEnabled ? ImageSource.camera : ImageSource.gallery;
}

class SiteScreen extends StatefulWidget {
  const SiteScreen({super.key});

  @override
  State<SiteScreen> createState() => _SiteScreenState();
}

class _SiteScreenState extends State<SiteScreen> {
  late final WebViewController _web;
  static const _alerts = MethodChannel('levago/pedidos');

  Future<void> _handleAlerts(JavaScriptMessage message) async {
    final url = Uri.tryParse(await _web.currentUrl() ?? '');
    if (url == null || url.scheme != 'https' || url.origin != 'https://levago.pages.dev') return;
    try {
      final data = jsonDecode(message.message) as Map<String, dynamic>;
      if (data['action'] == 'configure') {
        await _alerts.invokeMethod<void>('configure', {'app': data['app'], 'key': data['key']});
      } else if (data['action'] == 'sync') {
        await _alerts.invokeMethod<void>('sync');
      } else if (data['action'] == 'permission') {
        final status = data['ask'] == true
            ? await Permission.notification.request()
            : await Permission.notification.status;
        final token = status.isGranted ? await _alerts.invokeMethod<String>('token') : null;
        final detail = jsonEncode({'allowed': status.isGranted, 'token': token, 'app': data['app']});
        await _web.runJavaScript("if (location.origin === 'https://levago.pages.dev') { window.dispatchEvent(new CustomEvent('levago:permission', {detail: $detail})); }");
      }
    } on Exception {
      // Os avisos dentro do painel continuam disponíveis sem permissões do sistema.
    }
  }

  bool _loading = true;
  bool _offline = false;
  int _progress = 0;
  Timer? _watchdog;

  /// Se a página não abrir em 30 segundos, mostra o ecrã «Sem ligação» com «Tentar de novo».
  void _armWatchdog() {
    _watchdog?.cancel();
    _watchdog = Timer(const Duration(seconds: 30), () {
      if (mounted && _loading) setState(() => _offline = true);
    });
  }

  @override
  void dispose() {
    _watchdog?.cancel();
    _alerts.setMethodCallHandler(null);
    super.dispose();
  }

  @override
  void initState() {
    super.initState();
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.white)
      ..setNavigationDelegate(NavigationDelegate(
        onProgress: (p) => setState(() => _progress = p),
        onPageStarted: (_) {
          _armWatchdog();
          setState(() {
            _loading = true;
            _offline = false;
          });
        },
        onPageFinished: (url) async {
          if (LevaGoApp.ownHosts.contains(Uri.tryParse(url)?.host)) {
            await _web.runJavaScript("""
              document.querySelector('meta[name="viewport"]')?.setAttribute('content',
                'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
            """);
          }
          if (!mounted) return;
          _watchdog?.cancel();
          setState(() => _loading = false);
        },
        onWebResourceError: (e) {
          if (e.isForMainFrame ?? true) setState(() => _offline = true);
        },
        onNavigationRequest: (req) {
          final uri = Uri.tryParse(req.url);
          if (uri == null) return NavigationDecision.prevent;
          final inside = uri.scheme == 'https' && uri.port == 443 && LevaGoApp.ownHosts.contains(uri.host);
          if (inside) return NavigationDecision.navigate;
          // Telefone, WhatsApp, mapas e outros sites abrem fora da app.
          launchUrl(uri, mode: LaunchMode.externalApplication);
          return NavigationDecision.prevent;
        },
      ));

    final platform = _web.platform;
    if (platform is AndroidWebViewController) {
      platform.setMediaPlaybackRequiresUserGesture(true);
      platform.setOnShowFileSelector(_pickFiles);
      platform.setGeolocationPermissionsPromptCallbacks(
        onShowPrompt: (request) async {
          final status = await Permission.locationWhenInUse.request();
          return GeolocationPermissionsResponse(allow: status.isGranted, retain: status.isGranted);
        },
      );
    }
    _start();
  }

  Future<void> _start() async {
    // «LevaGoApp» no user agent: o site sabe que está na app, mesmo sem o parâmetro.
    await _web.enableZoom(false);
    final ua = await _web.getUserAgent();
    await _web.setUserAgent('${ua ?? ''} LevaGoApp/2.0 NativePhotoPicker'.trim());
    // Limpa ficheiros antigos guardados pela WebView: cada abertura usa a versão publicada do site.
    await _web.clearCache();
    _armWatchdog();
    await _web.addJavaScriptChannel('LevaGoAlerts', onMessageReceived: _handleAlerts);
    _alerts.setMethodCallHandler((call) async {
      if (call.method == 'open') {
        await _web.loadRequest(Uri.https('levago.pages.dev', call.arguments as String, {'app': 'android'}));
      }
    });
    final initial = await _alerts.invokeMethod<String>('initial');
    await _web.loadRequest(initial == null ? Uri.parse(LevaGoApp.siteUrl)
        : Uri.https('levago.pages.dev', initial, {'app': 'android'}));
  }

  /// Documentos do estafeta e fotos: o site pede um ficheiro, a app abre o seletor do telemóvel.
  Future<List<String>> _pickFiles(FileSelectorParams params) async {
    final multiple = params.mode == FileSelectorMode.openMultiple;
    final source = photoSource(params);
    try {
      if (source != null) {
        final picker = ImagePicker();
        if (multiple && source == ImageSource.gallery) {
          final images = await picker.pickMultiImage(
            maxWidth: 2560, maxHeight: 2560, requestFullMetadata: false,
          );
          return images.map((image) => Uri.file(image.path).toString()).toList();
        }
        final image = await picker.pickImage(
          source: source, maxWidth: 2560, maxHeight: 2560, requestFullMetadata: false,
        );
        return image == null ? [] : [Uri.file(image.path).toString()];
      }
      final result = await FilePicker.platform.pickFiles(allowMultiple: multiple);
      if (result == null) return [];
      final paths = result.paths.whereType<String>().where((path) => path.isNotEmpty);
      if (paths.isNotEmpty) return paths.map((path) => Uri.file(path).toString()).toList();
    } on Exception {
      // Devolver sempre o controlo ao WebView para permitir uma nova tentativa.
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        content: Text('Não foi possível abrir a selecção. Tente outra opção de envio.'),
      ));
    }
    return [];
  }

  Future<void> _back() async {
    if (await _web.canGoBack()) {
      await _web.goBack();
    } else {
      await SystemNavigator.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        backgroundColor: navy,
        body: SafeArea(
          child: Stack(
            children: [
              Positioned.fill(child: Container(color: Colors.white, child: WebViewWidget.fromPlatformCreationParams(
                // Alguns telemóveis (ex.: Huawei) não actualizam o ecrã da WebView no modo normal.
                // A composição híbrida desenha a página directamente e evita o ecrã parado.
                params: _web.platform is AndroidWebViewController
                    ? AndroidWebViewWidgetCreationParams(controller: _web.platform, displayWithHybridComposition: true)
                    : PlatformWebViewWidgetCreationParams(controller: _web.platform),
              ))),
              if (_loading && _progress < 100)
                Positioned(
                  top: 0,
                  left: 0,
                  right: 0,
                  child: LinearProgressIndicator(
                    value: _progress == 0 ? null : _progress / 100,
                    minHeight: 3,
                    color: orange,
                    backgroundColor: navy.withValues(alpha: 0.15),
                  ),
                ),
              if (_offline) Positioned.fill(child: _OfflineView(onRetry: () {
                setState(() => _offline = false);
                _armWatchdog();
                _web.loadRequest(Uri.parse(LevaGoApp.siteUrl));
              })),
            ],
          ),
        ),
      ),
    );
  }
}

class _OfflineView extends StatelessWidget {
  const _OfflineView({required this.onRetry});
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: navy,
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Image.asset('assets/icon-foreground.png', width: 140),
          const SizedBox(height: 8),
          const Text.rich(
            TextSpan(children: [
              TextSpan(text: 'Leva', style: TextStyle(color: Colors.white)),
              TextSpan(text: 'Go', style: TextStyle(color: orange)),
            ]),
            style: TextStyle(fontSize: 34, fontWeight: FontWeight.w800, fontStyle: FontStyle.italic),
          ),
          const SizedBox(height: 24),
          const Text(
            'Sem ligação à internet.',
            style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 6),
          const Text(
            'Verifica os dados móveis ou o Wi-Fi e tenta de novo.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Color(0xFFC7D3E6)),
          ),
          const SizedBox(height: 24),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton(
              style: FilledButton.styleFrom(backgroundColor: orange, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
              onPressed: onRetry,
              child: const Text('Tentar de novo', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            ),
          ),
        ],
      ),
    );
  }
}
