package com.example.smart_care_flutter

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors

class MainActivity : FlutterActivity() {
    // `smartcare/text_reader` -> `recognize(path)`: the lines of text found in an image file, top to
    // bottom, read on the device with Google ML Kit (the Latin model is bundled: no network needed).
    private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

    // `smartcare/pdf` -> the phone's own PDF engine, so a PDF is shown inside the app instead of
    // being handed to another one. `open(path)` -> [[width, height], ...] one pair per page, in points;
    // `render(path, index, width)` -> that page as PNG bytes `width` pixels wide; `close(path)`.
    // PdfRenderer lets one page be open at a time, so everything runs one job after another on this thread.
    private val pdfWork = Executors.newSingleThreadExecutor()
    private val pdfs = HashMap<String, Pair<ParcelFileDescriptor, PdfRenderer>>()

    override fun onDestroy() {
        pdfWork.execute { pdfs.values.forEach { (fd, r) -> runCatching { r.close(); fd.close() } }; pdfs.clear() }
        super.onDestroy()
    }

    private fun registerPdf(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "smartcare/pdf").setMethodCallHandler { call, result ->
            val path = call.argument<String>("path")
            if (path == null) {
                result.error("bad_pdf", "No file given.", null)
                return@setMethodCallHandler
            }
            fun reply(block: () -> Any?) {
                pdfWork.execute {
                    try {
                        val out = block()
                        runOnUiThread { result.success(out) }
                    } catch (e: Exception) {
                        runOnUiThread { result.error("bad_pdf", e.message ?: "The PDF could not be shown.", null) }
                    }
                }
            }
            when (call.method) {
                "open" -> reply {
                    pdfs.remove(path)?.let { (fd, r) -> r.close(); fd.close() }
                    val fd = ParcelFileDescriptor.open(File(path), ParcelFileDescriptor.MODE_READ_ONLY)
                    val renderer = try { PdfRenderer(fd) } catch (e: Exception) { fd.close(); throw e }
                    pdfs[path] = fd to renderer
                    (0 until renderer.pageCount).map { i ->
                        renderer.openPage(i).use { p -> listOf(p.width.toDouble(), p.height.toDouble()) }
                    }
                }
                "render" -> {
                    val index = call.argument<Int>("index") ?: 0
                    val width = (call.argument<Int>("width") ?: 1200).coerceIn(100, 4000)
                    reply {
                        val renderer = pdfs[path]?.second ?: throw IllegalStateException("The PDF is not open.")
                        renderer.openPage(index).use { page ->
                            val height = (width.toDouble() * page.height / page.width).toInt().coerceAtLeast(1)
                            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                            bitmap.eraseColor(Color.WHITE) // a PDF page has no background of its own
                            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            val bytes = ByteArrayOutputStream()
                            bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes)
                            bitmap.recycle()
                            bytes.toByteArray()
                        }
                    }
                }
                "close" -> reply { pdfs.remove(path)?.let { (fd, r) -> r.close(); fd.close() }; null }
                else -> result.notImplemented()
            }
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        registerPdf(flutterEngine)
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
