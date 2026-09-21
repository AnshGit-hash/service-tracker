package com.example.smart_care_flutter

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File

class MainActivity : FlutterActivity() {
    // `smartcare/text_reader` -> `recognize(path)`: the lines of text found in an image file, top to
    // bottom, read on the device with Google ML Kit (the Latin model is bundled: no network needed).
    private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "smartcare/text_reader").setMethodCallHandler { call, result ->
            if (call.method != "recognize") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            val path = call.argument<String>("path")
            if (path == null || !File(path).exists()) {
                result.error("bad_image", "The picture could not be opened.", null)
                return@setMethodCallHandler
            }
            try {
                val image = InputImage.fromFilePath(this, Uri.fromFile(File(path)))
                recognizer.process(image)
                    .addOnSuccessListener { text ->
                        val lines = text.textBlocks
                            .flatMap { it.lines }
                            .sortedBy { it.boundingBox?.top ?: 0 }
                            .map { it.text }
                        result.success(lines)
                    }
                    .addOnFailureListener { e -> result.error("recognize_failed", e.message, null) }
            } catch (e: Exception) {
                result.error("recognize_failed", e.message, null)
            }
        }
    }
}
