import Flutter
import UIKit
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
