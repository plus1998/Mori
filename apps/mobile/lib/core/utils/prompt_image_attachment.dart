import 'dart:convert';
import 'dart:typed_data';

import 'package:image_picker/image_picker.dart';
import 'package:uuid/uuid.dart';

import '../models/thread_models.dart';

const int kPromptImageUploadMaxBytes = 20 * 1024 * 1024;

enum PromptImagePickFailure { unsupportedType, tooLarge }

class PromptImagePickResult {
  const PromptImagePickResult.ok(this.attachment) : failure = null;

  const PromptImagePickResult.fail(this.failure) : attachment = null;

  final PromptImageAttachment? attachment;
  final PromptImagePickFailure? failure;
}

Future<PromptImagePickResult> promptImageAttachmentFromXFile(XFile file) async {
  final mediaType = promptImageMediaTypeFromPath(file.path);
  if (mediaType == null) {
    return const PromptImagePickResult.fail(
      PromptImagePickFailure.unsupportedType,
    );
  }

  return _fromBytes(await file.readAsBytes(), mediaType);
}

PromptImagePickResult promptImageAttachmentFromBytes(Uint8List bytes) {
  // Clipboard and keyboard images have no reliable filename or MIME type.
  final type = switch (bytes) {
    [0xff, 0xd8, 0xff, ...] => 'image/jpeg',
    [137, 80, 78, 71, 13, 10, 26, 10, ...] => 'image/png',
    [71, 73, 70, 56, 55 || 57, 97, ...] => 'image/gif',
    [82, 73, 70, 70, _, _, _, _, 87, 69, 66, 80, ...] => 'image/webp',
    _ => null,
  };
  return _fromBytes(bytes, type);
}

PromptImagePickResult _fromBytes(Uint8List bytes, String? mediaType) {
  if (bytes.isEmpty || mediaType == null) {
    return const PromptImagePickResult.fail(
      PromptImagePickFailure.unsupportedType,
    );
  }
  if (bytes.length > kPromptImageUploadMaxBytes) {
    return const PromptImagePickResult.fail(PromptImagePickFailure.tooLarge);
  }

  return PromptImagePickResult.ok(
    PromptImageAttachment(
      id: 'img_${const Uuid().v4()}',
      mediaType: mediaType,
      data: base64Encode(bytes),
    ),
  );
}

String? promptImageMediaTypeFromPath(String path) {
  final dotIndex = path.lastIndexOf('.');
  if (dotIndex < 0 || dotIndex == path.length - 1) return null;

  return switch (path.substring(dotIndex + 1).toLowerCase()) {
    'jpg' || 'jpeg' => 'image/jpeg',
    'png' => 'image/png',
    'gif' => 'image/gif',
    'webp' => 'image/webp',
    _ => null,
  };
}

String composerDraftContextKey({String? threadId, String? workspacePath}) {
  final thread = threadId?.trim() ?? '';
  if (thread.isNotEmpty) return 'thread:$thread';
  final workspace = workspacePath?.trim() ?? '';
  if (workspace.isNotEmpty) return 'landing:$workspace';
  throw StateError(
    'composer draft context key requires threadId or workspacePath',
  );
}
