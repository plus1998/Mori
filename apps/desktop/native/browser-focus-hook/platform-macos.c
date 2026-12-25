#include "platform.h"
#include <mach-o/dyld.h>
#include <mach-o/loader.h>
#include <pthread.h>
#include <stdint.h>
#include <string.h>

int mori_focus_is_ui_thread(void) { return pthread_main_np(); }
static int platform_fail(const char **error, const char *message) { *error = message; return -1; }

static const struct mach_header_64 *find_electron_framework(void) {
  const char suffix[] = "/Electron Framework.framework/Versions/A/Electron Framework";
  size_t suffix_length = sizeof(suffix) - 1;
  for (uint32_t i = 0; i < _dyld_image_count(); ++i) {
    const char *name = _dyld_get_image_name(i);
    size_t length = strlen(name);
    if (length >= suffix_length && strcmp(name + length - suffix_length, suffix) == 0)
      return (const struct mach_header_64 *)_dyld_get_image_header(i);
  }
  return NULL;
}

static int verify_framework_identity(
  const struct mach_header_64 *header,
  uintptr_t rva_a,
  size_t size_a,
  uintptr_t rva_b,
  size_t size_b,
  const char **error
) {
  // LC_UUID identifies the exact framework build; ASLR and re-signing do not change it.
  const uint8_t expected_uuid[16] = {
    0x4c,0x4c,0x44,0x0d,0x55,0x55,0x31,0x44,0xa1,0xd2,0x90,0x5e,0x01,0x04,0x38,0xe6
  };
  if (!header || header->magic != MH_MAGIC_64 || header->cputype != CPU_TYPE_ARM64)
    return platform_fail(error, "Unsupported Electron Framework image/architecture");
  const struct load_command *command = (const void *)(header + 1);
  int uuid_matches = 0, address_in_text = 0;
  for (uint32_t i = 0; i < header->ncmds; ++i) {
    if (command->cmd == LC_UUID)
      uuid_matches = memcmp(((const struct uuid_command *)command)->uuid, expected_uuid, 16) == 0;
    if (command->cmd == LC_SEGMENT_64) {
      const struct segment_command_64 *segment = (const void *)command;
      if (strcmp(segment->segname, "__TEXT") == 0)
        address_in_text = rva_a >= segment->vmaddr && rva_a + size_a <= segment->vmaddr + segment->vmsize &&
          rva_b >= segment->vmaddr && rva_b + size_b <= segment->vmaddr + segment->vmsize;
    }
    command = (const void *)((const uint8_t *)command + command->cmdsize);
  }
  if (!uuid_matches || !address_in_text)
    return platform_fail(error, "Electron Framework build fingerprint mismatch");
  return 0;
}

int mori_focus_resolve(void **focus_address, void **filter_address, const char **error) {
  const uint8_t signature[16] = {
    0xff,0x03,0x01,0xd1,0xf4,0x4f,0x02,0xa9,0xfd,0x7b,0x03,0xa9,0xfd,0xc3,0x00,0x91
  };
  const uint8_t filter_signature[16] = {
    0xf4,0x4f,0xbe,0xa9,0xfd,0x7b,0x01,0xa9,0xfd,0x43,0x00,0x91,0xf3,0x03,0x01,0xaa
  };
  const uintptr_t rva = 0x5059a80, filter_rva = 0x703396c;
  const struct mach_header_64 *header = find_electron_framework();
  if (verify_framework_identity(header, rva, sizeof(signature), filter_rva, sizeof(filter_signature), error) != 0)
    return -1;
  *focus_address = (uint8_t *)header + rva;
  if (memcmp(*focus_address, signature, sizeof(signature)) != 0)
    return platform_fail(error, "Electron focus function signature mismatch; native Agent clicks are disabled");

  *filter_address = (uint8_t *)header + filter_rva;
  if (memcmp(*filter_address, filter_signature, sizeof(filter_signature)) != 0)
    return platform_fail(error, "Electron event router signature mismatch; native Agent clicks are disabled");

  return 0;
}

int mori_ua_brand_resolve(void **major_address, void **full_address, const char **error) {
  // embedder_support::(anonymous namespace)::GetUserAgentBrand{Major,Full}VersionListInternal
  const uint8_t signature[16] = {
    0xff,0x43,0x02,0xd1,0xf4,0x4f,0x07,0xa9,0xfd,0x7b,0x08,0xa9,0xfd,0x03,0x02,0x91
  };
  const uintptr_t major_rva = 0x72c56fc, full_rva = 0x72c57cc;
  const struct mach_header_64 *header = find_electron_framework();
  if (verify_framework_identity(header, major_rva, sizeof(signature), full_rva, sizeof(signature), error) != 0)
    return -1;
  *major_address = (uint8_t *)header + major_rva;
  *full_address = (uint8_t *)header + full_rva;
  if (memcmp(*major_address, signature, sizeof(signature)) != 0 ||
      memcmp(*full_address, signature, sizeof(signature)) != 0)
    return platform_fail(error, "Electron UA brand function signature mismatch");
  return 0;
}

int mori_preferred_langs_resolve(void **target_address, const char **error) {
  // electron::GetPreferredLanguages()
  const uint8_t signature[16] = {
    0xff,0xc3,0x01,0xd1,0xf6,0x57,0x04,0xa9,0xf4,0x4f,0x05,0xa9,0xfd,0x7b,0x06,0xa9
  };
  const uintptr_t rva = 0x2ef3c90;
  const struct mach_header_64 *header = find_electron_framework();
  if (verify_framework_identity(header, rva, sizeof(signature), rva, sizeof(signature), error) != 0)
    return -1;
  *target_address = (uint8_t *)header + rva;
  if (memcmp(*target_address, signature, sizeof(signature)) != 0)
    return platform_fail(error, "Electron GetPreferredLanguages signature mismatch");
  return 0;
}

int mori_notif_perm_resolve(void **status_address, void **doc_result_address, const char **error) {
  // electron::ElectronPermissionManager::GetPermissionStatus / GetPermissionResultForCurrentDocument
  // (GetPermissionResultForOriginWithoutContext delegates directly to GetPermissionStatus.)
  const uint8_t status_sig[16] = {
    0xff,0xc3,0x01,0xd1,0xf6,0x57,0x04,0xa9,0xf4,0x4f,0x05,0xa9,0xfd,0x7b,0x06,0xa9
  };
  const uint8_t doc_sig[16] = {
    0xff,0xc3,0x03,0xd1,0xf8,0x5f,0x0b,0xa9,0xf6,0x57,0x0c,0xa9,0xf4,0x4f,0x0d,0xa9
  };
  const uintptr_t status_rva = 0x2dc7e40, doc_rva = 0x1ae4740;
  const struct mach_header_64 *header = find_electron_framework();
  if (verify_framework_identity(header, status_rva, sizeof(status_sig), doc_rva, sizeof(doc_sig), error) != 0)
    return -1;
  *status_address = (uint8_t *)header + status_rva;
  *doc_result_address = (uint8_t *)header + doc_rva;
  if (memcmp(*status_address, status_sig, sizeof(status_sig)) != 0 ||
      memcmp(*doc_result_address, doc_sig, sizeof(doc_sig)) != 0)
    return platform_fail(error, "Electron permission manager signature mismatch");
  return 0;
}
