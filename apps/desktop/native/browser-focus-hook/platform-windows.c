// Electron 45.1.0 official Windows x64 binary. Addresses come from its matching
// Breakpad symbols, checked against the PE code and CodeView/PDB identity.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "platform.h"

#if !defined(_M_X64) && !defined(__x86_64__)
#error Windows focus isolation supports x64 only
#endif

static DWORD ui_thread;
static char identity_error[256];
int mori_focus_is_ui_thread(void) { return ui_thread == 0 || GetCurrentThreadId() == ui_thread; }
static int platform_fail(const char **error, const char *message) { *error = message; return -1; }

static int resolve_pe_pair(
  uint32_t rva_a,
  const uint8_t *sig_a,
  size_t size_a,
  uint32_t rva_b,
  const uint8_t *sig_b,
  size_t size_b,
  void **out_a,
  void **out_b,
  const char **error
) {
  const uint8_t expected_pdb_guid[16] = {
    0x41,0x18,0xf2,0x15,0xf0,0xa0,0x15,0x45,0x4c,0x4c,0x44,0x20,0x50,0x44,0x42,0x2e
  };
  uint8_t *image = (uint8_t *)GetModuleHandleW(NULL);
  if (!image) return platform_fail(error, "Cannot find the Electron executable module");
  const IMAGE_DOS_HEADER *dos = (const void *)image;
  if (dos->e_magic != IMAGE_DOS_SIGNATURE || dos->e_lfanew < 0 || dos->e_lfanew > 0x100000)
    return platform_fail(error, "Invalid Electron PE header");
  const IMAGE_NT_HEADERS64 *nt = (const void *)(image + dos->e_lfanew);
  if (nt->Signature != IMAGE_NT_SIGNATURE || nt->FileHeader.Machine != IMAGE_FILE_MACHINE_AMD64 ||
      nt->OptionalHeader.Magic != IMAGE_NT_OPTIONAL_HDR64_MAGIC)
    return platform_fail(error, "Electron executable is not Windows x64 PE32+");
  uint32_t image_size = nt->OptionalHeader.SizeOfImage;
  if (rva_a + size_a > image_size || rva_b + size_b > image_size)
    return platform_fail(error, "Electron target addresses are outside the executable image");

  // Renaming the EXE, changing its icon/resources, or Authenticode signing can
  // change its file hash/size. The matching PDB GUID+age and code bytes survive.
  IMAGE_DATA_DIRECTORY debug = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_DEBUG];
  if (debug.VirtualAddress > image_size || debug.Size > image_size - debug.VirtualAddress)
    return platform_fail(error, "Invalid Electron PE debug directory");
  const IMAGE_DEBUG_DIRECTORY *entries = (const void *)(image + debug.VirtualAddress);
  int matched = 0;
  for (uint32_t i = 0; i < debug.Size / sizeof(*entries); ++i) {
    const IMAGE_DEBUG_DIRECTORY *entry = &entries[i];
    if (entry->Type != IMAGE_DEBUG_TYPE_CODEVIEW || entry->SizeOfData < 24 ||
        entry->AddressOfRawData > image_size || entry->SizeOfData > image_size - entry->AddressOfRawData)
      continue;
    const uint8_t *record = image + entry->AddressOfRawData;
    if (memcmp(record, "RSDS", 4) != 0) continue;
    uint32_t age;
    memcpy(&age, record + 20, sizeof(age));
    if (memcmp(record + 4, expected_pdb_guid, 16) == 0 && age == 1) matched = 1;
    else snprintf(identity_error, sizeof(identity_error),
      "Electron PDB identity mismatch (age=%lu, GUID bytes=%02x%02x%02x%02x...)",
      (unsigned long)age, record[4], record[5], record[6], record[7]);
  }
  if (!matched) return platform_fail(error, identity_error[0] ? identity_error : "Electron PDB identity missing");

  const IMAGE_SECTION_HEADER *section = IMAGE_FIRST_SECTION(nt);
  int a_executable = 0, b_executable = 0;
  for (unsigned i = 0; i < nt->FileHeader.NumberOfSections; ++i, ++section) {
    if (!(section->Characteristics & IMAGE_SCN_MEM_EXECUTE)) continue;
    uint64_t begin = section->VirtualAddress, end = begin + section->Misc.VirtualSize;
    if (rva_a >= begin && rva_a + size_a <= end) a_executable = 1;
    if (rva_b >= begin && rva_b + size_b <= end) b_executable = 1;
  }
  if (!a_executable || !b_executable)
    return platform_fail(error, "Electron target addresses are not in executable sections");
  if (memcmp(image + rva_a, sig_a, size_a) != 0 || memcmp(image + rva_b, sig_b, size_b) != 0)
    return platform_fail(error, "Electron target function instructions mismatch");
  *out_a = image + rva_a;
  *out_b = image + rva_b;
  ui_thread = GetCurrentThreadId();
  return 0;
}

int mori_focus_resolve(void **focus_address, void **filter_address, const char **error) {
  const uint8_t focus_signature[24] = {
    0x56,0x48,0x83,0xec,0x50,0x48,0x89,0xce,0x48,0x8b,0x05,0xa1,
    0x3d,0x16,0x08,0x48,0x31,0xe0,0x48,0x89,0x44,0x24,0x48,0x48
  };
  const uint8_t filter_signature[24] = {
    0x56,0x57,0x53,0x48,0x83,0xec,0x20,0x48,0x89,0xd6,0x48,0x89,
    0xcf,0x48,0x8d,0x0d,0x8c,0xaf,0x4f,0x0d,0xe8,0x87,0x5e,0xc3
  };
  return resolve_pe_pair(0x6526290, focus_signature, sizeof(focus_signature),
    0x11bd810, filter_signature, sizeof(filter_signature), focus_address, filter_address, error);
}

int mori_ua_brand_resolve(void **major_address, void **full_address, const char **error) {
  // embedder_support::(anonymous namespace)::GetUserAgentBrand{Major,Full}VersionListInternal
  const uint8_t major_signature[24] = {
    0x41,0x56,0x56,0x57,0x53,0x48,0x81,0xec,0x98,0x00,0x00,0x00,
    0x48,0x89,0xd7,0x48,0x89,0xce,0x48,0x8b,0x05,0x97,0xd0,0x15
  };
  const uint8_t full_signature[24] = {
    0x41,0x56,0x56,0x57,0x53,0x48,0x81,0xec,0x98,0x00,0x00,0x00,
    0x48,0x89,0xd7,0x48,0x89,0xce,0x48,0x8b,0x05,0x67,0xcf,0x15
  };
  return resolve_pe_pair(0x352cf90, major_signature, sizeof(major_signature),
    0x352d0c0, full_signature, sizeof(full_signature), major_address, full_address, error);
}

int mori_preferred_langs_resolve(void **target_address, const char **error) {
  // electron::GetPreferredLanguages()
  const uint8_t signature[24] = {
    0x41,0x57,0x41,0x56,0x56,0x57,0x53,0x48,0x83,0xec,0x70,0x48,
    0x89,0xce,0x48,0x8b,0x05,0xdb,0xf9,0x15,0x0b,0x48,0x31,0xe0
  };
  void *unused = NULL;
  return resolve_pe_pair(0x352a650, signature, sizeof(signature),
    0x352a650, signature, sizeof(signature), target_address, &unused, error);
}

int mori_notif_perm_resolve(void **status_address, void **doc_result_address, const char **error) {
  // electron::ElectronPermissionManager::GetPermissionStatus / GetPermissionResultForCurrentDocument
  // (GetPermissionResultForOriginWithoutContext delegates directly to GetPermissionStatus.)
  const uint8_t status_sig[24] = {
    0x41,0x57,0x41,0x56,0x56,0x57,0x53,0x48,0x81,0xec,0xa0,0x00,
    0x00,0x00,0x0f,0x29,0xb4,0x24,0x90,0x00,0x00,0x00,0x4d,0x89
  };
  const uint8_t doc_sig[24] = {
    0x41,0x57,0x41,0x56,0x41,0x55,0x41,0x54,0x56,0x57,0x55,0x53,
    0x48,0x81,0xec,0x18,0x01,0x00,0x00,0x0f,0x29,0xb4,0x24,0x00
  };
  return resolve_pe_pair(0x37372b0, status_sig, sizeof(status_sig),
    0x1183dd0, doc_sig, sizeof(doc_sig), status_address, doc_result_address, error);
}
