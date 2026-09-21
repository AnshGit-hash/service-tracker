import Flutter
import UIKit
import PDFKit
import Vision

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    registerTextReader(engineBridge.pluginRegistry.registrar(forPlugin: "SmartCareTextReader"))
    registerPdf(engineBridge.pluginRegistry.registrar(forPlugin: "SmartCarePdf"))
  }

  private var pdfs: [String: PDFDocument] = [:]

  /// `smartcare/pdf` -> the phone's own PDF engine (PDFKit), so a PDF is shown inside the app instead of
  /// being handed to another one. `open(path)` -> [[width, height], ...] one pair per page, in points;
  /// `render(path, index, width)` -> that page as PNG bytes `width` pixels wide; `close(path)`.
  private func registerPdf(_ registrar: FlutterPluginRegistrar?) {
    guard let registrar = registrar else { return }
    let channel = FlutterMethodChannel(name: "smartcare/pdf", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self, let args = call.arguments as? [String: Any], let path = args["path"] as? String else {
        result(FlutterMethodNotImplemented)
        return
      }
      func fail(_ message: String) { result(FlutterError(code: "bad_pdf", message: message, details: nil)) }
      /// A page's size as it is shown, so a page turned on its side reports width and height swapped.
      func shownSize(_ page: PDFPage) -> CGSize {
        let box = page.bounds(for: .cropBox)
        return page.rotation % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
      }
      switch call.method {
      case "open":
        guard let doc = PDFDocument(url: URL(fileURLWithPath: path)), !doc.isLocked, doc.pageCount > 0 else {
          fail("The PDF could not be opened.")
          return
        }
        self.pdfs[path] = doc
        result((0..<doc.pageCount).map { i -> [Double] in
          let size = doc.page(at: i).map(shownSize) ?? CGSize(width: 595, height: 842)
          return [Double(size.width), Double(size.height)]
        })
      case "render":
        guard let doc = self.pdfs[path], let index = args["index"] as? Int, let page = doc.page(at: index) else {
          fail("The PDF is not open.")
          return
        }
        let width = CGFloat(min(max((args["width"] as? Int) ?? 1200, 100), 4000))
        let size = shownSize(page)
        let target = CGSize(width: width, height: max(1, (width * size.height / size.width).rounded()))
        DispatchQueue.global(qos: .userInitiated).async {
          // A PDF page has no background of its own: put it on white.
          let format = UIGraphicsImageRendererFormat()
          format.scale = 1
          format.opaque = true
          let image = UIGraphicsImageRenderer(size: target, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: target))
            page.thumbnail(of: target, for: .cropBox).draw(in: CGRect(origin: .zero, size: target))
          }
          guard let png = image.pngData() else {
            DispatchQueue.main.async { fail("The page could not be drawn.") }
            return
          }
          DispatchQueue.main.async { result(FlutterStandardTypedData(bytes: png)) }
        }
      case "close":
        self.pdfs[path] = nil
        result(nil)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  /// `smartcare/text_reader` -> `recognize(path)`: the lines of text found in an image file, top to
  /// bottom, read on the device with Apple's Vision framework (no network, nothing uploaded).
  private func registerTextReader(_ registrar: FlutterPluginRegistrar?) {
    guard let registrar = registrar else { return }
    let channel = FlutterMethodChannel(name: "smartcare/text_reader", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { call, result in
      guard call.method == "recognize", let args = call.arguments as? [String: Any], let path = args["path"] as? String else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let image = UIImage(contentsOfFile: path), let cgImage = image.cgImage else {
        result(FlutterError(code: "bad_image", message: "The picture could not be opened.", details: nil))
        return
      }
      let request = VNRecognizeTextRequest { request, error in
        if let error = error {
          DispatchQueue.main.async { result(FlutterError(code: "recognize_failed", message: error.localizedDescription, details: nil)) }
          return
        }
        let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
        // Vision's origin is the bottom left, so the highest midY is the top line.
        let lines = observations
          .sorted { $0.boundingBox.midY > $1.boundingBox.midY }
          .compactMap { $0.topCandidates(1).first?.string }
        DispatchQueue.main.async { result(lines) }
      }
      request.recognitionLevel = .accurate
      // Serial numbers are not words: do not "correct" them into dictionary words.
      request.usesLanguageCorrection = false
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          try VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:]).perform([request])
        } catch {
          DispatchQueue.main.async { result(FlutterError(code: "recognize_failed", message: error.localizedDescription, details: nil)) }
        }
      }
    }
  }
}
