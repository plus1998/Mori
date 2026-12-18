package com.eco.eco_mobile

import org.apache.commons.compress.compressors.bzip2.BZip2CompressorOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException

class BsPatchTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun readOfftHandlesPositiveZeroAndNegativeSignMagnitude() {
        assertEquals(0L, BsPatch.readOfft(encodeOfft(0L), 0))
        assertEquals(42L, BsPatch.readOfft(encodeOfft(42L), 0))
        assertEquals(1234567890123L, BsPatch.readOfft(encodeOfft(1234567890123L), 0))
        assertEquals(-1L, BsPatch.readOfft(encodeOfft(-1L), 0))
        assertEquals(-9876543210L, BsPatch.readOfft(encodeOfft(-9876543210L), 0))
    }

    @Test
    fun applyReconstructsBinaryAcrossLargeBuffersAndNegativeSeek() {
        val oldData = ByteArray(150_000) { i -> ((i * 31 + 7) and 0xFF).toByte() }
        val newPart1 = ByteArray(80_000) { i -> ((oldData[i].toInt() + (i % 13)) and 0xFF).toByte() }
        val extraInsert = "MORI-ANDROID-BSPATCH-INSERTION".encodeToByteArray()
        // Rewind oldPos backwards by 10_000 bytes and apply diff across 40_000 bytes.
        val rewindOldPos = 80_000 - 10_000
        val newPart2 = ByteArray(40_000) { i ->
            ((oldData[rewindOldPos + i].toInt() - 5) and 0xFF).toByte()
        }
        val expectedNew = ByteArray(newPart1.size + extraInsert.size + newPart2.size)
        System.arraycopy(newPart1, 0, expectedNew, 0, newPart1.size)
        System.arraycopy(extraInsert, 0, expectedNew, newPart1.size, extraInsert.size)
        System.arraycopy(newPart2, 0, expectedNew, newPart1.size + extraInsert.size, newPart2.size)

        val diff1 = ByteArray(newPart1.size) { i ->
            ((newPart1[i].toInt() - oldData[i].toInt()) and 0xFF).toByte()
        }
        val diff2 = ByteArray(newPart2.size) { i ->
            ((newPart2[i].toInt() - oldData[rewindOldPos + i].toInt()) and 0xFF).toByte()
        }

        val ctrlBytes = ByteArrayOutputStream().apply {
            // Triple 1: add 80_000, copy extraInsert.size, seek -10_000
            write(encodeOfft(newPart1.size.toLong()))
            write(encodeOfft(extraInsert.size.toLong()))
            write(encodeOfft(-10_000L))
            // Triple 2: add 40_000, copy 0, seek 0
            write(encodeOfft(newPart2.size.toLong()))
            write(encodeOfft(0L))
            write(encodeOfft(0L))
        }.toByteArray()

        val diffBytes = ByteArrayOutputStream().apply {
            write(diff1)
            write(diff2)
        }.toByteArray()

        val patchBytes = buildBsdiff40Patch(
            ctrlRaw = ctrlBytes,
            diffRaw = diffBytes,
            extraRaw = extraInsert,
            newSize = expectedNew.size.toLong(),
        )

        val oldFile = File(tempFolder.root, "old.apk").apply { writeBytes(oldData) }
        val patchFile = File(tempFolder.root, "delta.patch").apply { writeBytes(patchBytes) }
        val outputFile = File(tempFolder.root, "new.apk")
        val expectedFile = File(tempFolder.root, "expected.apk").apply { writeBytes(expectedNew) }

        val result = BsPatch.apply(oldFile, patchFile, outputFile)

        assertTrue(outputFile.isFile)
        assertEquals(expectedNew.size.toLong(), result.size)
        assertEquals(BsPatch.computeSha256(expectedFile), result.sha256)
        assertArrayEquals(expectedNew, outputFile.readBytes())
    }

    @Test
    fun applyRejectsInvalidMagicAndDeletesPartialOutput() {
        val oldFile = File(tempFolder.root, "old.apk").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val badPatch = File(tempFolder.root, "bad.patch").apply {
            writeBytes("NOTBSDIF000000000000000000000000".encodeToByteArray())
        }
        val outputFile = File(tempFolder.root, "broken.apk")

        var threw = false
        try {
            BsPatch.apply(oldFile, badPatch, outputFile)
        } catch (_: IOException) {
            threw = true
        }

        assertTrue(threw)
        assertFalse(outputFile.exists())
    }

    private fun buildBsdiff40Patch(
        ctrlRaw: ByteArray,
        diffRaw: ByteArray,
        extraRaw: ByteArray,
        newSize: Long,
    ): ByteArray {
        val ctrlBz2 = bzip2(ctrlRaw)
        val diffBz2 = bzip2(diffRaw)
        val extraBz2 = bzip2(extraRaw)
        return ByteArrayOutputStream().apply {
            write("BSDIFF40".encodeToByteArray())
            write(encodeOfft(ctrlBz2.size.toLong()))
            write(encodeOfft(diffBz2.size.toLong()))
            write(encodeOfft(newSize))
            write(ctrlBz2)
            write(diffBz2)
            write(extraBz2)
        }.toByteArray()
    }

    private fun bzip2(raw: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        BZip2CompressorOutputStream(out).use { bz2 ->
            bz2.write(raw)
        }
        return out.toByteArray()
    }

    private fun encodeOfft(value: Long): ByteArray {
        val negative = value < 0
        var mag = if (negative) -value else value
        val buf = ByteArray(8)
        for (i in 0 until 8) {
            buf[i] = (mag and 0xFF).toByte()
            mag = mag ushr 8
        }
        if (negative) {
            buf[7] = (buf[7].toInt() or 0x80).toByte()
        }
        return buf
    }
}
