// Native browser hooks for pinned Electron 45.1.0 desktop builds:
// 1. Focus isolation: classify each native event at dispatch time (kFromDebugger).
// 2. UA Client Hints brand: supply "Google Chrome" additional_brand_version natively
//    from GetUserAgentBrand{Major,Full}VersionListInternal so main frame, iframes,
//    Web/Service Workers and Sec-CH-UA headers stay consistent without JS injection.
#include "frida-gum.h"
#include "platform.h"
#include <stdint.h>
#include <string.h>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
static inline void atomic_inc_u64(uint64_t *target) {
  InterlockedIncrement64((volatile LONG64 *)target);
}
#else
static inline void atomic_inc_u64(uint64_t *target) {
  __atomic_fetch_add(target, 1, __ATOMIC_RELAXED);
}
#endif

typedef void (*FocusFunction)(void *, void *);
typedef int (*FilterFunction)(void *, const void *, const void *);
typedef struct {
  uint8_t brand[24];
  uint8_t version[24];
  uint8_t has_value;
  uint8_t pad[7];
} MoriOptionalBrand;

static GumInterceptor *interceptor;
static FocusFunction original_focus;
static FilterFunction original_filter;
static void *focus_address, *filter_address;
static int installed;
static int gum_initialized;
static MORI_THREAD_LOCAL unsigned filter_depth;
static MORI_THREAD_LOCAL int event_from_debugger;
static uint64_t blocked_count, allowed_count;
static const char *last_error = "";

static MoriOptionalBrand ua_major_brand, ua_full_brand;
static GumInvocationListener *ua_major_listener, *ua_full_listener;
static int ua_brand_installed;
static uint64_t ua_major_hits, ua_full_hits;
static const char *ua_last_error = "";

typedef struct { uint64_t begin, end, cap; } MoriEmptyVec;
static void *preferred_langs_address;
static void *original_preferred_langs;
static int preferred_langs_installed;
static const char *preferred_langs_error = "";

// PermissionName::NOTIFICATIONS == 1, PermissionStatus::DENIED == 1, ASK == 2.
enum { MORI_PERM_NAME_NOTIFICATIONS = 1, MORI_PERM_STATUS_DENIED = 1, MORI_PERM_STATUS_ASK = 2 };
enum { MORI_PERM_STACK_CAP = 16 };
static GumInvocationListener *notif_status_listener, *notif_doc_listener;
static int notif_perm_installed;
static uint64_t notif_perm_hits;
static const char *notif_perm_error = "";
static MORI_THREAD_LOCAL unsigned notif_status_depth;
static MORI_THREAD_LOCAL uint8_t notif_status_is_notif[MORI_PERM_STACK_CAP];
static MORI_THREAD_LOCAL unsigned notif_doc_depth;
static MORI_THREAD_LOCAL uint8_t notif_doc_is_notif[MORI_PERM_STACK_CAP];
static MORI_THREAD_LOCAL void *notif_doc_sret[MORI_PERM_STACK_CAP];

#define API MORI_EXPORT
static int fail(const char *message) { last_error = message; return -1; }
static int ua_fail(const char *message) { ua_last_error = message; return -1; }
static int langs_fail(const char *message) { preferred_langs_error = message; return -1; }
static int notif_fail(const char *message) { notif_perm_error = message; return -1; }

static void release_shared_interceptor_if_idle(void) {
  if (!installed && !ua_brand_installed && !preferred_langs_installed && !notif_perm_installed && interceptor) {
    g_object_unref(interceptor);
    interceptor = NULL;
  }
}

static uint8_t is_notifications_descriptor(void *descriptor_ptr) {
  if (!descriptor_ptr) return 0;
  void *inner = *(void **)descriptor_ptr;
  if (!inner) return 0;
  return *(const int32_t *)inner == MORI_PERM_NAME_NOTIFICATIONS ? 1 : 0;
}

typedef struct { GObject parent; int is_doc_result; } MoriNotifPermListener;
typedef struct { GObjectClass parent_class; } MoriNotifPermListenerClass;

static void mori_notif_perm_listener_iface_init(gpointer g_iface, gpointer iface_data);

G_DEFINE_TYPE_EXTENDED(MoriNotifPermListener, mori_notif_perm_listener, G_TYPE_OBJECT, 0,
  G_IMPLEMENT_INTERFACE(GUM_TYPE_INVOCATION_LISTENER, mori_notif_perm_listener_iface_init))

static void mori_notif_perm_on_enter(GumInvocationListener *listener, GumInvocationContext *ic) {
  MoriNotifPermListener *self = (MoriNotifPermListener *)listener;
  if (!self->is_doc_result) {
    // GetPermissionStatus: macOS x1 (arg 1), Win64 rdx (arg 1).
    void *desc = gum_invocation_context_get_nth_argument(ic, 1);
    unsigned d = notif_status_depth++;
    if (d < MORI_PERM_STACK_CAP) notif_status_is_notif[d] = is_notifications_descriptor(desc);
    return;
  }
#ifdef _WIN32
  // Win64 MSVC member sret: rcx=this, rdx=sret (arg 1), r8=descriptor* (arg 2).
  void *sret = gum_invocation_context_get_nth_argument(ic, 1);
  void *desc = gum_invocation_context_get_nth_argument(ic, 2);
#else
  // ARM64 SysV member sret: x8=sret, x0=this, x1=descriptor* (arg 1).
  void *sret = (void *)(uintptr_t)ic->cpu_context->x[8];
  void *desc = gum_invocation_context_get_nth_argument(ic, 1);
#endif
  unsigned d = notif_doc_depth++;
  if (d < MORI_PERM_STACK_CAP) {
    uint8_t match = is_notifications_descriptor(desc);
    notif_doc_is_notif[d] = match;
    notif_doc_sret[d] = match ? sret : NULL;
  }
}

static void mori_notif_perm_on_leave(GumInvocationListener *listener, GumInvocationContext *ic) {
  MoriNotifPermListener *self = (MoriNotifPermListener *)listener;
  if (!self->is_doc_result) {
    if (notif_status_depth == 0) return;
    unsigned d = --notif_status_depth;
    if (d < MORI_PERM_STACK_CAP && notif_status_is_notif[d]) {
      uintptr_t ret = (uintptr_t)gum_invocation_context_get_return_value(ic);
      if ((uint32_t)ret == MORI_PERM_STATUS_DENIED) {
        gum_invocation_context_replace_return_value(ic, (gpointer)(uintptr_t)MORI_PERM_STATUS_ASK);
        atomic_inc_u64(&notif_perm_hits);
      }
    }
    return;
  }
  if (notif_doc_depth == 0) return;
  unsigned d = --notif_doc_depth;
  if (d < MORI_PERM_STACK_CAP && notif_doc_is_notif[d] && notif_doc_sret[d]) {
    uint32_t *status = (uint32_t *)notif_doc_sret[d];
    if (*status == MORI_PERM_STATUS_DENIED) {
      *status = MORI_PERM_STATUS_ASK;
      atomic_inc_u64(&notif_perm_hits);
    }
  }
}

static void mori_notif_perm_listener_iface_init(gpointer g_iface, gpointer iface_data) {
  (void)iface_data;
  GumInvocationListenerInterface *iface = (GumInvocationListenerInterface *)g_iface;
  iface->on_enter = mori_notif_perm_on_enter;
  iface->on_leave = mori_notif_perm_on_leave;
}

static void mori_notif_perm_listener_class_init(MoriNotifPermListenerClass *klass) { (void)klass; }
static void mori_notif_perm_listener_init(MoriNotifPermListener *self) { (void)self; }

#ifdef _WIN32
static MoriEmptyVec *empty_preferred_langs(MoriEmptyVec *out) {
  out->begin = 0;
  out->end = 0;
  out->cap = 0;
  return out;
}
#else
static MoriEmptyVec empty_preferred_langs(void) {
  MoriEmptyVec empty = {0, 0, 0};
  return empty;
}
#endif

static GumInterceptor *obtain_shared_interceptor(void) {
  if (!gum_initialized) {
    gum_init_embedded();
    gum_initialized = 1;
  }
  if (!interceptor) interceptor = gum_interceptor_obtain();
  return interceptor;
}

static void set_libcxx_short_string(uint8_t dst[24], const char *text) {
  memset(dst, 0, 24);
  size_t len = strlen(text);
#ifdef _WIN32
  // Electron 45.1.0 Windows x64 libc++ stores short length<<1 at byte[0].
  dst[0] = (uint8_t)(len << 1);
  memcpy(dst + 1, text, len);
#else
  // Electron 45.1.0 macOS arm64 libc++ stores short length at byte[23].
  memcpy(dst, text, len);
  dst[23] = (uint8_t)len;
#endif
}

typedef struct {
  GObject parent;
  MoriOptionalBrand *replacement;
  uint64_t *hits;
} MoriUaBrandListener;

typedef struct {
  GObjectClass parent_class;
} MoriUaBrandListenerClass;

static void mori_ua_brand_listener_iface_init(gpointer g_iface, gpointer iface_data);

G_DEFINE_TYPE_EXTENDED(MoriUaBrandListener, mori_ua_brand_listener, G_TYPE_OBJECT, 0,
  G_IMPLEMENT_INTERFACE(GUM_TYPE_INVOCATION_LISTENER, mori_ua_brand_listener_iface_init))

static void mori_ua_brand_listener_on_enter(GumInvocationListener *listener, GumInvocationContext *ic) {
  MoriUaBrandListener *self = (MoriUaBrandListener *)listener;
#ifdef _WIN32
  // Win64 MSVC ABI: rcx (arg 0) is sret Vector*, rdx (arg 1) is optional*.
  const guint arg_index = 1;
#else
  // ARM64 SysV ABI: x8 is sret Vector*, x0 (arg 0) is optional*.
  const guint arg_index = 0;
#endif
  uint8_t *opt = (uint8_t *)gum_invocation_context_get_nth_argument(ic, arg_index);
  if (opt && opt[0x30] == 0) {
    gum_invocation_context_replace_nth_argument(ic, arg_index, self->replacement);
    atomic_inc_u64(self->hits);
  }
}

static void mori_ua_brand_listener_on_leave(GumInvocationListener *listener, GumInvocationContext *ic) {
  (void)listener;
  (void)ic;
}

static void mori_ua_brand_listener_iface_init(gpointer g_iface, gpointer iface_data) {
  (void)iface_data;
  GumInvocationListenerInterface *iface = (GumInvocationListenerInterface *)g_iface;
  iface->on_enter = mori_ua_brand_listener_on_enter;
  iface->on_leave = mori_ua_brand_listener_on_leave;
}

static void mori_ua_brand_listener_class_init(MoriUaBrandListenerClass *klass) { (void)klass; }
static void mori_ua_brand_listener_init(MoriUaBrandListener *self) { (void)self; }

static void isolated_focus(void *contents, void *widget) {
  if (event_from_debugger) {
    ++blocked_count;
    return;
  }
  ++allowed_count;
  original_focus(contents, widget);
}

// input::RenderInputRouter::FilterInputEvent calls OnInputEventPreDispatch
// synchronously. The WebInputEvent retains kFromDebugger even if CDP hit-testing
// queued it earlier. Physical user events do not have that native flag.
static int isolated_filter(void *router, const void *event, const void *latency) {
  uint32_t modifiers;
  memcpy(&modifiers, (const uint8_t *)event + 0x34, sizeof(modifiers));
  int previous = event_from_debugger;
  event_from_debugger = (modifiers & (1u << 23)) != 0;
  ++filter_depth;
  int result = original_filter(router, event, latency);
  --filter_depth;
  event_from_debugger = previous;
  return result;
}

API const char *mori_browser_focus_error(void) { return last_error; }

API int mori_browser_focus_install(void) {
  if (!mori_focus_is_ui_thread()) return fail("Focus Hook must be installed on the UI thread");
  if (installed) return 0;
  const char *resolve_error = "";
  if (mori_focus_resolve(&focus_address, &filter_address, &resolve_error) != 0)
    return fail(resolve_error);

  GumInterceptor *active = obtain_shared_interceptor();
  gum_interceptor_begin_transaction(active);
  GumReplaceReturn result = gum_interceptor_replace(active, focus_address,
    isolated_focus, NULL, (gpointer *)&original_focus);
  GumReplaceReturn filter_result = result == GUM_REPLACE_OK ? gum_interceptor_replace(
    active, filter_address, isolated_filter, NULL, (gpointer *)&original_filter) : GUM_REPLACE_WRONG_SIGNATURE;
  if (result != GUM_REPLACE_OK || filter_result != GUM_REPLACE_OK) {
    if (result == GUM_REPLACE_OK) gum_interceptor_revert(active, focus_address);
    gum_interceptor_end_transaction(active);
    release_shared_interceptor_if_idle();
    return fail("Frida Gum could not install Electron input/focus interception");
  }
  gum_interceptor_end_transaction(active);
  installed = 1;
  last_error = "";
  return 0;
}

API unsigned mori_browser_focus_depth(void) { return filter_depth; }
API uint64_t mori_browser_focus_blocked(void) { return blocked_count; }
API uint64_t mori_browser_focus_allowed(void) { return allowed_count; }

API int mori_browser_focus_uninstall(void) {
  if (!mori_focus_is_ui_thread() || filter_depth) return fail("Cannot remove Focus Hook during native input dispatch");
  if (!installed) return 0;
  gum_interceptor_revert(interceptor, filter_address);
  gum_interceptor_revert(interceptor, focus_address);
  if (!gum_interceptor_flush(interceptor)) return fail("Focus Hook still has active invocations");
  installed = 0;
  release_shared_interceptor_if_idle();
  // Keep the dylib and Gum runtime loaded until process exit; no callback can outlive them.
  return 0;
}

API const char *mori_browser_ua_brand_error(void) { return ua_last_error; }
API uint64_t mori_browser_ua_brand_major_hits(void) { return ua_major_hits; }
API uint64_t mori_browser_ua_brand_full_hits(void) { return ua_full_hits; }

API int mori_browser_ua_brand_install(void) {
  if (!mori_focus_is_ui_thread()) return ua_fail("UA brand Hook must be installed on the UI thread");
  if (ua_brand_installed) return 0;
  void *major_address = NULL, *full_address = NULL;
  const char *resolve_error = "";
  if (mori_ua_brand_resolve(&major_address, &full_address, &resolve_error) != 0)
    return ua_fail(resolve_error);

  set_libcxx_short_string(ua_major_brand.brand, "Google Chrome");
  set_libcxx_short_string(ua_major_brand.version, "156");
  ua_major_brand.has_value = 1;

  set_libcxx_short_string(ua_full_brand.brand, "Google Chrome");
  set_libcxx_short_string(ua_full_brand.version, "156.0.8078.49");
  ua_full_brand.has_value = 1;

  GumInterceptor *active = obtain_shared_interceptor();
  MoriUaBrandListener *major_listener = g_object_new(mori_ua_brand_listener_get_type(), NULL);
  major_listener->replacement = &ua_major_brand;
  major_listener->hits = &ua_major_hits;
  MoriUaBrandListener *full_listener = g_object_new(mori_ua_brand_listener_get_type(), NULL);
  full_listener->replacement = &ua_full_brand;
  full_listener->hits = &ua_full_hits;

  gum_interceptor_begin_transaction(active);
  GumAttachReturn r1 = gum_interceptor_attach(active, major_address,
    (GumInvocationListener *)major_listener, NULL, GUM_ATTACH_FLAGS_NONE);
  GumAttachReturn r2 = r1 == GUM_ATTACH_OK ? gum_interceptor_attach(active, full_address,
    (GumInvocationListener *)full_listener, NULL, GUM_ATTACH_FLAGS_NONE) : GUM_ATTACH_WRONG_SIGNATURE;
  if (r1 != GUM_ATTACH_OK || r2 != GUM_ATTACH_OK) {
    if (r1 == GUM_ATTACH_OK) gum_interceptor_detach(active, (GumInvocationListener *)major_listener);
    gum_interceptor_end_transaction(active);
    g_object_unref(major_listener);
    g_object_unref(full_listener);
    release_shared_interceptor_if_idle();
    return ua_fail("Frida Gum could not attach Electron UA brand interception");
  }
  gum_interceptor_end_transaction(active);
  ua_major_listener = (GumInvocationListener *)major_listener;
  ua_full_listener = (GumInvocationListener *)full_listener;
  ua_brand_installed = 1;
  ua_last_error = "";
  return 0;
}

API int mori_browser_ua_brand_uninstall(void) {
  if (!mori_focus_is_ui_thread()) return ua_fail("UA brand Hook must be removed on the UI thread");
  if (!ua_brand_installed) return 0;
  gum_interceptor_detach(interceptor, ua_full_listener);
  gum_interceptor_detach(interceptor, ua_major_listener);
  if (!gum_interceptor_flush(interceptor)) return ua_fail("UA brand Hook still has active invocations");
  g_object_unref(ua_full_listener);
  g_object_unref(ua_major_listener);
  ua_full_listener = NULL;
  ua_major_listener = NULL;
  ua_brand_installed = 0;
  release_shared_interceptor_if_idle();
  return 0;
}

API const char *mori_browser_preferred_langs_error(void) { return preferred_langs_error; }

// Align WebContents navigator.languages with Chromium Service Worker global scope
// (both fall back to GetApplicationLocale instead of appending OS-specific tags like zh-Hans-CN).
API int mori_browser_preferred_langs_install(void) {
  if (!mori_focus_is_ui_thread()) return langs_fail("Preferred languages Hook must be installed on the UI thread");
  if (preferred_langs_installed) return 0;
  const char *resolve_error = "";
  if (mori_preferred_langs_resolve(&preferred_langs_address, &resolve_error) != 0)
    return langs_fail(resolve_error);
  GumInterceptor *active = obtain_shared_interceptor();
  gum_interceptor_begin_transaction(active);
  GumReplaceReturn result = gum_interceptor_replace(active, preferred_langs_address,
    empty_preferred_langs, NULL, &original_preferred_langs);
  gum_interceptor_end_transaction(active);
  if (result != GUM_REPLACE_OK) {
    release_shared_interceptor_if_idle();
    return langs_fail("Frida Gum could not replace Electron GetPreferredLanguages");
  }
  preferred_langs_installed = 1;
  preferred_langs_error = "";
  return 0;
}

API int mori_browser_preferred_langs_uninstall(void) {
  if (!mori_focus_is_ui_thread()) return langs_fail("Preferred languages Hook must be removed on the UI thread");
  if (!preferred_langs_installed) return 0;
  gum_interceptor_revert(interceptor, preferred_langs_address);
  if (!gum_interceptor_flush(interceptor)) return langs_fail("Preferred languages Hook still has active invocations");
  preferred_langs_installed = 0;
  release_shared_interceptor_if_idle();
  return 0;
}

API const char *mori_browser_notif_perm_error(void) { return notif_perm_error; }
API uint64_t mori_browser_notif_perm_hits(void) { return notif_perm_hits; }

// Report DENIED notification queries as ASK (default / prompt) so websites see
// standard fresh-Chrome state while setPermissionRequestHandler continues denying prompts.
API int mori_browser_notif_perm_install(void) {
  if (!mori_focus_is_ui_thread()) return notif_fail("Notification permission Hook must be installed on the UI thread");
  if (notif_perm_installed) return 0;
  void *status_address = NULL, *doc_result_address = NULL;
  const char *resolve_error = "";
  if (mori_notif_perm_resolve(&status_address, &doc_result_address, &resolve_error) != 0)
    return notif_fail(resolve_error);
  GumInterceptor *active = obtain_shared_interceptor();
  MoriNotifPermListener *sl = g_object_new(mori_notif_perm_listener_get_type(), NULL);
  sl->is_doc_result = 0;
  MoriNotifPermListener *dl = g_object_new(mori_notif_perm_listener_get_type(), NULL);
  dl->is_doc_result = 1;
  gum_interceptor_begin_transaction(active);
  GumAttachReturn r1 = gum_interceptor_attach(active, status_address,
    (GumInvocationListener *)sl, NULL, GUM_ATTACH_FLAGS_NONE);
  GumAttachReturn r2 = r1 == GUM_ATTACH_OK ? gum_interceptor_attach(active, doc_result_address,
    (GumInvocationListener *)dl, NULL, GUM_ATTACH_FLAGS_NONE) : GUM_ATTACH_WRONG_SIGNATURE;
  if (r1 != GUM_ATTACH_OK || r2 != GUM_ATTACH_OK) {
    if (r1 == GUM_ATTACH_OK) gum_interceptor_detach(active, (GumInvocationListener *)sl);
    gum_interceptor_end_transaction(active);
    g_object_unref(sl);
    g_object_unref(dl);
    release_shared_interceptor_if_idle();
    return notif_fail("Frida Gum could not attach Electron notification permission interception");
  }
  gum_interceptor_end_transaction(active);
  notif_status_listener = (GumInvocationListener *)sl;
  notif_doc_listener = (GumInvocationListener *)dl;
  notif_perm_installed = 1;
  notif_perm_error = "";
  return 0;
}

API int mori_browser_notif_perm_uninstall(void) {
  if (!mori_focus_is_ui_thread()) return notif_fail("Notification permission Hook must be removed on the UI thread");
  if (!notif_perm_installed) return 0;
  gum_interceptor_detach(interceptor, notif_doc_listener);
  gum_interceptor_detach(interceptor, notif_status_listener);
  if (!gum_interceptor_flush(interceptor)) return notif_fail("Notification permission Hook still has active invocations");
  g_object_unref(notif_doc_listener);
  g_object_unref(notif_status_listener);
  notif_doc_listener = NULL;
  notif_status_listener = NULL;
  notif_perm_installed = 0;
  release_shared_interceptor_if_idle();
  return 0;
}
