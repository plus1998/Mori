package com.eco.eco_mobile

import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import kotlin.math.max
import kotlin.math.min

internal data class BsPatchResult(
    val sha256: String,
    val size: Long,
)

/**
 * Streaming implementation of the standard bsdiff 4.x (`BSDIFF40`) bspatch algorithm.
 *
 * Compatible with patches produced by `bsdiff` on Ubuntu/Linux/macOS while keeping
 * heap usage bounded regardless of APK size.
 */
internal object BsPatch {
    private const val HEADER_SIZE = 32
    private const val BUFFER_SIZE = 64 * 1024
    private val MAGIC = byteArrayOf(
        'B'.code.toByte(),
        'S'.code.toByte(),
        'D'.code.toByte(),
        'I'.code.toByte(),
        'F'.code.toByte(),
        'F'.code.toByte(),
        '4'.code.toByte(),
        '0'.code.toByte(),
    )

    fun computeSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(BUFFER_SIZE)
        FileInputStream(file).use { input ->
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().toHexLower()
    }

    fun apply(oldFile: File, patchFile: File, outputFile: File): BsPatchResult {
        if (!oldFile.isFile) {
            throw IOException("Base APK does not exist: ${oldFile.path}")
        }
        if (!patchFile.isFile) {
            throw IOException("Patch file does not exist: ${patchFile.path}")
        }
        val patchLength = patchFile.length()
        if (patchLength < HEADER_SIZE) {
            throw IOException("Corrupt patch: shorter than BSDIFF40 header.")
        }

        val header = ByteArray(HEADER_SIZE)
        FileInputStream(patchFile).use { input ->
            readFully(input, header, 0, HEADER_SIZE)
        }
        for (index in MAGIC.indices) {
            if (header[index] != MAGIC[index]) {
                throw IOException("Corrupt patch: invalid BSDIFF40 magic header.")
            }
        }

        val ctrlLen = readOfft(header, 8)
        val dataLen = readOfft(header, 16)
        val newSize = readOfft(header, 24)
        if (ctrlLen < 0 || dataLen < 0 || newSize < 0) {
            throw IOException("Corrupt patch: negative header sizes ($ctrlLen, $dataLen, $newSize).")
        }
        val extraOffset = HEADER_SIZE.toLong() + ctrlLen + dataLen
        if (extraOffset < HEADER_SIZE || extraOffset > patchLength) {
            throw IOException("Corrupt patch: header lengths exceed patch size ($extraOffset > $patchLength).")
        }
        val extraLen = patchLength - extraOffset

        outputFile.parentFile?.let { parent ->
            if (!parent.isDirectory && !parent.mkdirs()) {
                throw IOException("Failed to create output directory: ${parent.path}")
            }
        }

        val digest = MessageDigest.getInstance("SHA-256")
        val oldSize = oldFile.length()

        try {
            RandomAccessFile(oldFile, "r").use { oldRaf ->
                BZip2CompressorInputStream(
                    BufferedInputStream(
                        SliceInputStream(patchFile, HEADER_SIZE.toLong(), ctrlLen),
                        16 * 1024,
                    ),
                ).use { ctrlStream ->
                    BZip2CompressorInputStream(
                        BufferedInputStream(
                            SliceInputStream(patchFile, HEADER_SIZE.toLong() + ctrlLen, dataLen),
                            16 * 1024,
                        ),
                    ).use { diffStream ->
                        BZip2CompressorInputStream(
                            BufferedInputStream(
                                SliceInputStream(patchFile, extraOffset, extraLen),
                                16 * 1024,
                            ),
                        ).use { extraStream ->
                            BufferedOutputStream(FileOutputStream(outputFile), BUFFER_SIZE).use { out ->
                                val ctrlBuf = ByteArray(24)
                                val workBuf = ByteArray(BUFFER_SIZE)
                                val oldBuf = ByteArray(BUFFER_SIZE)
                                var oldPos = 0L
                                var newPos = 0L

                                while (newPos < newSize) {
                                    readFully(ctrlStream, ctrlBuf, 0, 24)
                                    val addLen = readOfft(ctrlBuf, 0)
                                    val copyLen = readOfft(ctrlBuf, 8)
                                    val seekDelta = readOfft(ctrlBuf, 16)

                                    if (addLen < 0 || copyLen < 0) {
                                        throw IOException("Corrupt patch: negative control length ($addLen, $copyLen).")
                                    }
                                    if (addLen > newSize - newPos) {
                                        throw IOException("Corrupt patch: diff block overflows output size.")
                                    }

                                    var remainingAdd = addLen
                                    while (remainingAdd > 0) {
                                        val chunk = min(remainingAdd, workBuf.size.toLong()).toInt()
                                        readFully(diffStream, workBuf, 0, chunk)

                                        val overlapStart = max(0L, oldPos)
                                        val overlapEnd = min(oldSize, oldPos + chunk)
                                        if (overlapEnd > overlapStart) {
                                            val overlapLen = (overlapEnd - overlapStart).toInt()
                                            val diffOffset = (overlapStart - oldPos).toInt()
                                            oldRaf.seek(overlapStart)
                                            oldRaf.readFully(oldBuf, 0, overlapLen)
                                            for (i in 0 until overlapLen) {
                                                val targetIndex = diffOffset + i
                                                workBuf[targetIndex] =
                                                    ((workBuf[targetIndex].toInt() + oldBuf[i].toInt()) and 0xFF).toByte()
                                            }
                                        }

                                        out.write(workBuf, 0, chunk)
                                        digest.update(workBuf, 0, chunk)
                                        newPos += chunk
                                        oldPos += chunk
                                        remainingAdd -= chunk
                                    }

                                    if (copyLen > newSize - newPos) {
                                        throw IOException("Corrupt patch: extra block overflows output size.")
                                    }

                                    var remainingCopy = copyLen
                                    while (remainingCopy > 0) {
                                        val chunk = min(remainingCopy, workBuf.size.toLong()).toInt()
                                        readFully(extraStream, workBuf, 0, chunk)
                                        out.write(workBuf, 0, chunk)
                                        digest.update(workBuf, 0, chunk)
                                        newPos += chunk
                                        remainingCopy -= chunk
                                    }

                                    oldPos += seekDelta
                                }

                                out.flush()
                            }
                        }
                    }
                }
            }

            return BsPatchResult(
                sha256 = digest.digest().toHexLower(),
                size = newSize,
            )
        } catch (error: Exception) {
            outputFile.delete()
            throw error
        }
    }

    internal fun readOfft(buf: ByteArray, offset: Int): Long {
        var y = (buf[offset + 7].toInt() and 0x7F).toLong()
        for (index in 6 downTo 0) {
            y = (y shl 8) or (buf[offset + index].toInt() and 0xFF).toLong()
        }
        if ((buf[offset + 7].toInt() and 0x80) != 0) {
            y = -y
        }
        return y
    }

    private fun readFully(input: InputStream, buffer: ByteArray, offset: Int, length: Int) {
        var readTotal = 0
        while (readTotal < length) {
            val read = input.read(buffer, offset + readTotal, length - readTotal)
            if (read < 0) {
                throw IOException("Corrupt patch: unexpected end of stream.")
            }
            readTotal += read
        }
    }

    private fun ByteArray.toHexLower(): String {
        val hexChars = "0123456789abcdef"
        val result = StringBuilder(size * 2)
        for (byte in this) {
            val value = byte.toInt() and 0xFF
            result.append(hexChars[value ushr 4])
            result.append(hexChars[value and 0x0F])
        }
        return result.toString()
    }
}

private class SliceInputStream(
    file: File,
    startOffset: Long,
    length: Long,
) : InputStream() {
    private val raf = RandomAccessFile(file, "r").apply {
        seek(startOffset)
    }
    private var remaining = length

    override fun read(): Int {
        if (remaining <= 0) return -1
        val value = raf.read()
        if (value >= 0) {
            remaining -= 1
        }
        return value
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        if (len == 0) return 0
        if (remaining <= 0) return -1
        val toRead = min(len.toLong(), remaining).toInt()
        val read = raf.read(b, off, toRead)
        if (read > 0) {
            remaining -= read
        }
        return read
    }

    override fun close() {
        raf.close()
    }
}
