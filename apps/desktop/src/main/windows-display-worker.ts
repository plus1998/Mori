// Runs in Windows PowerShell 5.1, off Electron's main thread. System.Management
// is part of Windows; external monitors use the same DDC/CI APIs as Twinkle Tray.
// https://learn.microsoft.com/en-us/windows/win32/wmicoreprov/wmimonitorbrightness
// https://learn.microsoft.com/en-us/windows/win32/monitor/using-the-high-level-monitor-configuration-functions
export const WINDOWS_DISPLAY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
if ([Console]::InputEncoding.CodePage -ne 65001) { [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false) }
if ([Console]::OutputEncoding.CodePage -ne 65001) { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) }
Add-Type -ReferencedAssemblies System.dll,System.Core.dll,System.Management.dll -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Management;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

public class MoriMonitor {
  public string key, name, error;
  public bool internalDisplay;
  public double value;
}
public static class MoriDisplays {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct DisplayDevice {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceKey;
  }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct MonitorInfo {
    public int cbSize;
    public Rect monitor, work;
    public uint flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string device;
  }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct PhysicalMonitor {
    public IntPtr handle;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string description;
  }
  [StructLayout(LayoutKind.Sequential)] struct Luid { public uint LowPart; public int HighPart; }
  [StructLayout(LayoutKind.Sequential)] struct DisplayConfigRational { public uint Numerator; public uint Denominator; }
  [StructLayout(LayoutKind.Sequential)] struct DisplayConfig2DRegion { public uint cx; public uint cy; }
  [StructLayout(LayoutKind.Sequential)]
  struct DisplayConfigVideoSignalInfo {
    public ulong pixelRate;
    public DisplayConfigRational hSyncFreq;
    public DisplayConfigRational vSyncFreq;
    public DisplayConfig2DRegion activeSize;
    public DisplayConfig2DRegion totalSize;
    public uint videoStandard;
    public uint scanLineOrdering;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct DisplayConfigSourceMode {
    public uint width;
    public uint height;
    public uint pixelFormat;
    public int posX;
    public int posY;
  }
  [StructLayout(LayoutKind.Explicit, Size=64)]
  struct DisplayConfigModeInfo {
    [FieldOffset(0)] public uint infoType;
    [FieldOffset(4)] public uint id;
    [FieldOffset(8)] public Luid adapterId;
    [FieldOffset(16)] public DisplayConfigVideoSignalInfo targetMode;
    [FieldOffset(16)] public DisplayConfigSourceMode sourceMode;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct DisplayConfigPathSourceInfo {
    public Luid adapterId;
    public uint id;
    public uint modeInfoIdx;
    public uint statusFlags;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct DisplayConfigPathTargetInfo {
    public Luid adapterId;
    public uint id;
    public uint modeInfoIdx;
    public uint outputTechnology;
    public uint rotation;
    public uint scaling;
    public DisplayConfigRational refreshRate;
    public uint scanLineOrdering;
    public int targetAvailable;
    public uint statusFlags;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct DisplayConfigPathInfo {
    public DisplayConfigPathSourceInfo sourceInfo;
    public DisplayConfigPathTargetInfo targetInfo;
    public uint flags;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct DisplayConfigDeviceInfoHeader {
    public uint type;
    public uint size;
    public Luid adapterId;
    public uint id;
  }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct DisplayConfigTargetDeviceName {
    public DisplayConfigDeviceInfoHeader header;
    public uint flags;
    public uint outputTechnology;
    public ushort edidManufactureId;
    public ushort edidProductCodeId;
    public uint connectorInstance;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string monitorFriendlyDeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string monitorDevicePath;
  }
  const uint QDC_ALL_PATHS = 0x00000001u;
  const uint QDC_ONLY_ACTIVE_PATHS = 0x00000002u;
  const uint DISPLAYCONFIG_PATH_ACTIVE = 0x00000001u;
  const uint DISPLAYCONFIG_PATH_MODE_IDX_INVALID = 0xFFFFFFFFu;
  const uint DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE = 1u;
  const uint DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME = 2u;
  const uint SDC_TOPOLOGY_SUPPLIED = 0x00000010u;
  const uint SDC_USE_SUPPLIED_DISPLAY_CONFIG = 0x00000020u;
  const uint SDC_VALIDATE = 0x00000040u;
  const uint SDC_APPLY = 0x00000080u;
  const uint SDC_ALLOW_CHANGES = 0x00000400u;
  const uint SDC_ALLOW_PATH_ORDER_CHANGES = 0x00002000u;
  delegate bool MonitorCallback(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr rect, MonitorCallback callback, IntPtr data);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfoW(IntPtr monitor, ref MonitorInfo info);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool EnumDisplayDevicesW(string device, uint index, ref DisplayDevice info, uint flags);
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPathArrayElements, out uint numModeInfoArrayElements);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint numPathArrayElements, [Out] DisplayConfigPathInfo[] pathArray, ref uint numModeInfoArrayElements, [Out] DisplayConfigModeInfo[] modeInfoArray, IntPtr currentTopologyId);
  [DllImport("user32.dll")] static extern int SetDisplayConfig(uint numPathArrayElements, DisplayConfigPathInfo[] pathArray, uint numModeInfoArrayElements, DisplayConfigModeInfo[] modeInfoArray, uint flags);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(ref DisplayConfigTargetDeviceName requestPacket);
  [DllImport("dxva2.dll", SetLastError=true)] static extern bool GetNumberOfPhysicalMonitorsFromHMONITOR(IntPtr monitor, out uint count);
  [DllImport("dxva2.dll", SetLastError=true)] static extern bool GetPhysicalMonitorsFromHMONITOR(IntPtr monitor, uint count, [Out] PhysicalMonitor[] monitors);
  [DllImport("dxva2.dll")] static extern bool DestroyPhysicalMonitors(uint count, PhysicalMonitor[] monitors);
  [DllImport("dxva2.dll", SetLastError=true)] static extern bool GetMonitorBrightness(IntPtr monitor, out uint min, out uint value, out uint max);
  [DllImport("dxva2.dll", SetLastError=true)] static extern bool SetMonitorBrightness(IntPtr monitor, uint value);

  static Exception NativeError(string operation) {
    return new InvalidOperationException(operation + " failed (" + Marshal.GetLastWin32Error() + "). Check DDC/CI support and the monitor's settings.");
  }
  static string Identity(string id) {
    // EDD_GET_DEVICE_INTERFACE_NAME gives \\?\DISPLAY#vendor#instance#{guid};
    // WMI gives DISPLAY\vendor\instance_0. Match the actual PnP instance.
    if (id.StartsWith(@"\\?\")) {
      var parts=id.Substring(4).Split('#');
      if (parts.Length >= 3) id=parts[0]+"\\"+parts[1]+"\\"+parts[2];
    }
    return Regex.Replace(id.Replace("MONITOR\\", "DISPLAY\\"), @"_\d+$", "");
  }
  static string IdentityFromKey(string key) {
    if (String.IsNullOrEmpty(key)) return null;
    string raw = null;
    if (key.StartsWith("wmi:", StringComparison.Ordinal)) raw = key.Substring(4);
    else if (key.StartsWith("ddc:", StringComparison.Ordinal)) raw = Regex.Replace(key.Substring(4), @":\d+$", "");
    else if (key.StartsWith("unsupported:", StringComparison.Ordinal)) {
      string rest = key.Substring(12);
      if (rest.StartsWith(@"\\?\", StringComparison.Ordinal)) raw = rest;
    }
    if (String.IsNullOrEmpty(raw)) return null;
    string id = Identity(raw);
    return id.StartsWith("DISPLAY\\", StringComparison.OrdinalIgnoreCase) ? id : null;
  }
  static string AdapterKey(Luid adapterId) {
    return adapterId.LowPart.ToString() + ":" + adapterId.HighPart.ToString();
  }
  static string TargetKey(DisplayConfigPathTargetInfo target) {
    return AdapterKey(target.adapterId) + ":" + target.id.ToString();
  }
  static void QueryConfig(uint flags, out DisplayConfigPathInfo[] paths, out DisplayConfigModeInfo[] modes) {
    for (int attempt = 0; attempt < 5; attempt++) {
      uint pathCount;
      uint modeCount;
      int status = GetDisplayConfigBufferSizes(flags, out pathCount, out modeCount);
      if (status != 0) throw new InvalidOperationException("GetDisplayConfigBufferSizes failed (" + status + ").");
      paths = new DisplayConfigPathInfo[(int)pathCount];
      modes = new DisplayConfigModeInfo[(int)modeCount];
      status = QueryDisplayConfig(flags, ref pathCount, paths, ref modeCount, modes, IntPtr.Zero);
      if (status == 0) {
        if (pathCount != paths.Length) Array.Resize(ref paths, (int)pathCount);
        if (modeCount != modes.Length) Array.Resize(ref modes, (int)modeCount);
        return;
      }
      if (status != 122) throw new InvalidOperationException("QueryDisplayConfig failed (" + status + ").");
    }
    throw new InvalidOperationException("QueryDisplayConfig failed (122).");
  }
  static string GetTargetIdentity(Luid adapterId, uint targetId) {
    var name = new DisplayConfigTargetDeviceName();
    name.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME;
    name.header.size = (uint)Marshal.SizeOf(typeof(DisplayConfigTargetDeviceName));
    name.header.adapterId = adapterId;
    name.header.id = targetId;
    if (DisplayConfigGetDeviceInfo(ref name) != 0 || String.IsNullOrEmpty(name.monitorDevicePath)) return null;
    return Identity(name.monitorDevicePath);
  }
  static HashSet<string> GetActiveIdentities() {
    var active = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    DisplayConfigPathInfo[] activePaths;
    DisplayConfigModeInfo[] activeModes;
    QueryConfig(QDC_ONLY_ACTIVE_PATHS, out activePaths, out activeModes);
    for (int i = 0; i < activePaths.Length; i++) {
      if ((activePaths[i].flags & DISPLAYCONFIG_PATH_ACTIVE) == 0) continue;
      string id = GetTargetIdentity(activePaths[i].targetInfo.adapterId, activePaths[i].targetInfo.id);
      if (id != null) active.Add(id);
    }
    return active;
  }
  static void CompactModes(
    List<DisplayConfigPathInfo> paths,
    DisplayConfigModeInfo[] sourceModes,
    out DisplayConfigPathInfo[] outPaths,
    out DisplayConfigModeInfo[] outModes
  ) {
    var modeMap = new Dictionary<uint, uint>();
    var newModes = new List<DisplayConfigModeInfo>();
    outPaths = new DisplayConfigPathInfo[paths.Count];
    for (int i = 0; i < paths.Count; i++) {
      var p = paths[i];
      if (p.sourceInfo.modeInfoIdx != DISPLAYCONFIG_PATH_MODE_IDX_INVALID && p.sourceInfo.modeInfoIdx < (uint)sourceModes.Length) {
        uint mapped;
        if (!modeMap.TryGetValue(p.sourceInfo.modeInfoIdx, out mapped)) {
          mapped = (uint)newModes.Count;
          modeMap[p.sourceInfo.modeInfoIdx] = mapped;
          newModes.Add(sourceModes[(int)p.sourceInfo.modeInfoIdx]);
        }
        p.sourceInfo.modeInfoIdx = mapped;
      } else {
        p.sourceInfo.modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
      }
      if (p.targetInfo.modeInfoIdx != DISPLAYCONFIG_PATH_MODE_IDX_INVALID && p.targetInfo.modeInfoIdx < (uint)sourceModes.Length) {
        uint mapped;
        if (!modeMap.TryGetValue(p.targetInfo.modeInfoIdx, out mapped)) {
          mapped = (uint)newModes.Count;
          modeMap[p.targetInfo.modeInfoIdx] = mapped;
          newModes.Add(sourceModes[(int)p.targetInfo.modeInfoIdx]);
        }
        p.targetInfo.modeInfoIdx = mapped;
      } else {
        p.targetInfo.modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
      }
      outPaths[i] = p;
    }
    outModes = newModes.ToArray();
  }
  static void EnsurePrimaryOrigin(DisplayConfigModeInfo[] modes) {
    int firstSource = -1;
    for (int i = 0; i < modes.Length; i++) {
      if (modes[i].infoType != DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE) continue;
      if (firstSource < 0) firstSource = i;
      if (modes[i].sourceMode.posX == 0 && modes[i].sourceMode.posY == 0) return;
    }
    if (firstSource < 0) return;
    int dx = modes[firstSource].sourceMode.posX;
    int dy = modes[firstSource].sourceMode.posY;
    for (int i = 0; i < modes.Length; i++) {
      if (modes[i].infoType != DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE) continue;
      modes[i].sourceMode.posX -= dx;
      modes[i].sourceMode.posY -= dy;
    }
  }
  static DisplayConfigPathInfo[] StripModeIndices(List<DisplayConfigPathInfo> paths) {
    var result = new DisplayConfigPathInfo[paths.Count];
    for (int i = 0; i < paths.Count; i++) {
      var p = paths[i];
      p.flags = DISPLAYCONFIG_PATH_ACTIVE;
      p.sourceInfo.modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
      p.targetInfo.modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
      result[i] = p;
    }
    return result;
  }
  static void WaitForActiveState(string targetIdentity, bool expectedEnabled, string key) {
    var sw = Stopwatch.StartNew();
    while (GetActiveIdentities().Contains(targetIdentity) != expectedEnabled) {
      if (sw.ElapsedMilliseconds >= 3000) {
        throw new InvalidOperationException("Display " + key + ": timed out waiting for display to " + (expectedEnabled ? "enable" : "disable") + ".");
      }
      Thread.Sleep(150);
    }
  }
  static List<MoriMonitor> Run(string target, double? requested) {
    var result = new List<MoriMonitor>();
    var internalIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    HashSet<string> activeIdentities = null;
    try { activeIdentities = GetActiveIdentities(); } catch { }
    string wmiError = null;
    try {
      using (var search = new ManagementObjectSearcher(@"root\wmi", "SELECT * FROM WmiMonitorBrightness WHERE Active = TRUE"))
      using (var collection = search.Get()) {
        foreach (ManagementObject monitor in collection) using (monitor) {
          string instance = (string)monitor["InstanceName"];
          string pnpIdentity = Identity(instance);
          // Skip internal WMI panels disabled via SetDisplayConfig whose driver
          // instance remains active in root\wmi while detached from the desktop.
          if (activeIdentities != null && activeIdentities.Count > 0 && !activeIdentities.Contains(pnpIdentity)) continue;
          internalIds.Add(pnpIdentity);
          string key = "wmi:" + instance;
          if (target != null && target != key) continue;
          var entry = new MoriMonitor { key=key, name=instance, internalDisplay=true };
          try {
            byte[] levels = (byte[])monitor["Level"];
            if (levels == null || levels.Length < 2) throw new InvalidOperationException("WMI brightness levels unavailable.");
            byte min=255, max=0;
            foreach (byte level in levels) { min=Math.Min(min, level); max=Math.Max(max, level); }
            if (min >= max) throw new InvalidOperationException("WMI brightness range unavailable.");
            entry.value = ((byte)monitor["CurrentBrightness"] - min) / (double)(max-min);
            if (requested.HasValue) {
              double wanted = min + requested.Value * (max-min);
              byte nearest=levels[0];
              foreach (byte level in levels) if (Math.Abs(level-wanted) < Math.Abs(nearest-wanted)) nearest=level;
              bool found=false;
              using (var methodsSearch = new ManagementObjectSearcher(@"root\wmi", "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active = TRUE"))
              using (var methods = methodsSearch.Get()) {
                foreach (ManagementObject method in methods) using (method) {
                  if (!String.Equals((string)method["InstanceName"], instance, StringComparison.OrdinalIgnoreCase)) continue;
                  object status = method.InvokeMethod("WmiSetBrightness", new object[] { (uint)0, nearest });
                  if (Convert.ToUInt32(status) != 0) throw new InvalidOperationException("WmiSetBrightness failed (" + status + ").");
                  found=true;
                }
              }
              if (!found) throw new InvalidOperationException("WMI brightness control unavailable.");
            }
          } catch (Exception error) { entry.error=error.Message; }
          result.Add(entry);
        }
      }
    } catch (Exception error) { wmiError=error.Message; }

    Exception enumerationError = null;
    MonitorCallback callback = delegate(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data) {
      try {
      var info = new MonitorInfo { cbSize=Marshal.SizeOf(typeof(MonitorInfo)) };
      if (!GetMonitorInfoW(monitor, ref info)) throw NativeError("GetMonitorInfo");
      var device = new DisplayDevice { cb=Marshal.SizeOf(typeof(DisplayDevice)) };
      if (!EnumDisplayDevicesW(info.device, 0, ref device, 1) || String.IsNullOrEmpty(device.DeviceID)) {
        result.Add(new MoriMonitor { key="unsupported:"+info.device, name=info.device, error="A stable monitor identity is unavailable." });
        return true;
      }
      if (internalIds.Contains(Identity(device.DeviceID))) return true;
      uint count;
      if (!GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, out count) || count == 0) {
        result.Add(new MoriMonitor { key="ddc:"+device.DeviceID, name=device.DeviceString, error="Physical monitor control unavailable."+(wmiError == null ? "" : " WMI: "+wmiError) });
        return true;
      }
      if (count > 1) {
        result.Add(new MoriMonitor { key="unsupported:"+device.DeviceID, name=device.DeviceString, error="Multiple physical monitors share this logical display; independent stable identities are unavailable." });
        return true;
      }
      var physical = new PhysicalMonitor[count];
      if (!GetPhysicalMonitorsFromHMONITOR(monitor, count, physical)) throw NativeError("GetPhysicalMonitors");
      try {
        for (int i=0; i<physical.Length; i++) {
          string key="ddc:"+device.DeviceID+":"+i;
          if (target != null && target != key) continue;
          var entry = new MoriMonitor { key=key, name=physical[i].description };
          try {
            uint min, current, max;
            if (!GetMonitorBrightness(physical[i].handle, out min, out current, out max)) throw NativeError("GetMonitorBrightness");
            if (max <= min) throw new InvalidOperationException("Monitor brightness range unavailable.");
            entry.value=(current-min)/(double)(max-min);
            if (requested.HasValue && !SetMonitorBrightness(physical[i].handle, (uint)Math.Round(min+requested.Value*(max-min)))) throw NativeError("SetMonitorBrightness");
          } catch (Exception error) { entry.error=error.Message; }
          result.Add(entry);
        }
      } finally { DestroyPhysicalMonitors(count, physical); }
      return true;
      } catch (Exception error) { enumerationError=error; return false; }
    };
    bool enumerated=EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, callback, IntPtr.Zero);
    if (enumerationError != null) throw enumerationError;
    if (!enumerated) throw NativeError("EnumDisplayMonitors");
    return result;
  }
  public static MoriMonitor[] List() { return Run(null, null).ToArray(); }
  public static MoriMonitor Read(string key) {
    foreach (var entry in Run(key, null)) if (entry.key == key) {
      if (entry.error != null) throw new InvalidOperationException(entry.error);
      return entry;
    }
    throw new InvalidOperationException("Monitor disconnected: "+key);
  }
  public static void Write(string key, double value) {
    if (Double.IsNaN(value) || value < 0 || value > 1) throw new ArgumentOutOfRangeException("value");
    foreach (var entry in Run(key, value)) if (entry.key == key) {
      if (entry.error != null) throw new InvalidOperationException(entry.error);
      return;
    }
    throw new InvalidOperationException("Monitor disconnected: "+key);
  }
  public static bool IsOnline(string key) {
    string targetIdentity = IdentityFromKey(key);
    if (targetIdentity == null) throw new InvalidOperationException("A stable monitor identity is unavailable for power control: " + key);
    return GetActiveIdentities().Contains(targetIdentity);
  }
  public static void SetEnabled(string key, bool enabled) {
    string targetIdentity = IdentityFromKey(key);
    if (targetIdentity == null) throw new InvalidOperationException("A stable monitor identity is unavailable for power control: " + key);
    if (!enabled) {
      DisableDisplay(targetIdentity, key);
    } else {
      EnableDisplay(targetIdentity, key);
    }
  }
  static void DisableDisplay(string targetIdentity, string key) {
    DisplayConfigPathInfo[] activePaths;
    DisplayConfigModeInfo[] activeModes;
    QueryConfig(QDC_ONLY_ACTIVE_PATHS, out activePaths, out activeModes);
    var kept = new List<DisplayConfigPathInfo>();
    var remainingTargets = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    int matched = 0;
    for (int i = 0; i < activePaths.Length; i++) {
      var p = activePaths[i];
      if ((p.flags & DISPLAYCONFIG_PATH_ACTIVE) == 0) continue;
      string id = GetTargetIdentity(p.targetInfo.adapterId, p.targetInfo.id);
      if (id != null && String.Equals(id, targetIdentity, StringComparison.OrdinalIgnoreCase)) {
        matched++;
      } else {
        kept.Add(p);
        remainingTargets.Add(TargetKey(p.targetInfo));
      }
    }
    if (matched == 0) {
      DisplayConfigPathInfo[] allPaths;
      DisplayConfigModeInfo[] allModes;
      QueryConfig(QDC_ALL_PATHS, out allPaths, out allModes);
      for (int i = 0; i < allPaths.Length; i++) {
        if (allPaths[i].targetInfo.targetAvailable == 0) continue;
        string id = GetTargetIdentity(allPaths[i].targetInfo.adapterId, allPaths[i].targetInfo.id);
        if (id != null && String.Equals(id, targetIdentity, StringComparison.OrdinalIgnoreCase)) return;
      }
      throw new InvalidOperationException("Display not found: " + key);
    }
    if (remainingTargets.Count < 1) {
      throw new InvalidOperationException("At least one display must remain enabled.");
    }
    DisplayConfigPathInfo[] newPaths;
    DisplayConfigModeInfo[] newModes;
    CompactModes(kept, activeModes, out newPaths, out newModes);
    EnsurePrimaryOrigin(newModes);
    // Do not pass SDC_SAVE_TO_DATABASE so disabling is session-scoped like macOS
    // kCGConfigureForSession and reverts cleanly on reboot or replug.
    uint applyFlags = SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG | SDC_ALLOW_CHANGES;
    int status = SetDisplayConfig((uint)newPaths.Length, newPaths, (uint)newModes.Length, newModes, applyFlags);
    if (status != 0) throw new InvalidOperationException("Display " + key + ": SetDisplayConfig(disable) failed (" + status + ").");
    WaitForActiveState(targetIdentity, false, key);
  }
  static void EnableDisplay(string targetIdentity, string key) {
    if (GetActiveIdentities().Contains(targetIdentity)) return;
    DisplayConfigPathInfo[] allPaths;
    DisplayConfigModeInfo[] allModes;
    QueryConfig(QDC_ALL_PATHS, out allPaths, out allModes);
    var activePaths = new List<DisplayConfigPathInfo>();
    var usedSources = new Dictionary<string, HashSet<uint>>(StringComparer.OrdinalIgnoreCase);
    var candidates = new List<DisplayConfigPathInfo>();
    for (int i = 0; i < allPaths.Length; i++) {
      var p = allPaths[i];
      if ((p.flags & DISPLAYCONFIG_PATH_ACTIVE) != 0) {
        activePaths.Add(p);
        string adapter = AdapterKey(p.sourceInfo.adapterId);
        HashSet<uint> ids;
        if (!usedSources.TryGetValue(adapter, out ids)) {
          ids = new HashSet<uint>();
          usedSources[adapter] = ids;
        }
        ids.Add(p.sourceInfo.id);
      } else if (p.targetInfo.targetAvailable != 0) {
        string id = GetTargetIdentity(p.targetInfo.adapterId, p.targetInfo.id);
        if (id != null && String.Equals(id, targetIdentity, StringComparison.OrdinalIgnoreCase)) {
          candidates.Add(p);
        }
      }
    }
    if (candidates.Count == 0) {
      throw new InvalidOperationException("Display is disconnected or unavailable: " + key);
    }
    var freeCandidates = new List<DisplayConfigPathInfo>();
    for (int i = 0; i < candidates.Count; i++) {
      var c = candidates[i];
      string adapter = AdapterKey(c.sourceInfo.adapterId);
      HashSet<uint> ids;
      if (!usedSources.TryGetValue(adapter, out ids) || !ids.Contains(c.sourceInfo.id)) {
        freeCandidates.Add(c);
      }
    }
    if (freeCandidates.Count == 0) {
      throw new InvalidOperationException("No free display source is available to re-enable display: " + key);
    }
    // 1. Prefer restoring the user's saved multi-monitor topology from the Windows
    // display database (original primary, coordinates, resolution and DPI scale).
    for (int i = 0; i < freeCandidates.Count; i++) {
      var combined = new List<DisplayConfigPathInfo>(activePaths);
      combined.Add(freeCandidates[i]);
      var topoPaths = StripModeIndices(combined);
      if (SetDisplayConfig((uint)topoPaths.Length, topoPaths, 0u, null, SDC_VALIDATE | SDC_TOPOLOGY_SUPPLIED | SDC_ALLOW_PATH_ORDER_CHANGES) == 0) {
        int topoStatus = SetDisplayConfig((uint)topoPaths.Length, topoPaths, 0u, null, SDC_APPLY | SDC_TOPOLOGY_SUPPLIED | SDC_ALLOW_PATH_ORDER_CHANGES);
        if (topoStatus == 0) {
          WaitForActiveState(targetIdentity, true, key);
          return;
        }
      }
    }
    // 2. If this subset combination is not in the display database, activate the
    // target path while preserving existing active modes (falling back to OS mode
    // selection if strict driver validation rejects mixed mode indices).
    var chosen = freeCandidates[0];
    chosen.flags = DISPLAYCONFIG_PATH_ACTIVE;
    chosen.sourceInfo.modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
    chosen.targetInfo.modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
    DisplayConfigPathInfo[] compactActive;
    DisplayConfigModeInfo[] compactModes;
    CompactModes(activePaths, allModes, out compactActive, out compactModes);
    var suppliedPaths = new DisplayConfigPathInfo[compactActive.Length + 1];
    Array.Copy(compactActive, suppliedPaths, compactActive.Length);
    suppliedPaths[compactActive.Length] = chosen;
    uint suppliedFlags = SDC_USE_SUPPLIED_DISPLAY_CONFIG | SDC_ALLOW_CHANGES;
    int status;
    if (SetDisplayConfig((uint)suppliedPaths.Length, suppliedPaths, (uint)compactModes.Length, compactModes, SDC_VALIDATE | suppliedFlags) == 0) {
      status = SetDisplayConfig((uint)suppliedPaths.Length, suppliedPaths, (uint)compactModes.Length, compactModes, SDC_APPLY | suppliedFlags);
    } else {
      var fallbackList = new List<DisplayConfigPathInfo>(activePaths);
      fallbackList.Add(chosen);
      var stripped = StripModeIndices(fallbackList);
      status = SetDisplayConfig((uint)stripped.Length, stripped, 0u, null, SDC_APPLY | suppliedFlags);
    }
    if (status != 0) throw new InvalidOperationException("Display " + key + ": SetDisplayConfig(enable) failed (" + status + ").");
    WaitForActiveState(targetIdentity, true, key);
  }
}
'@
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $request = ConvertFrom-Json -InputObject $line
    switch ($request.operation) {
      'list' { $result = @([MoriDisplays]::List()) }
      'get' { $result = [MoriDisplays]::Read([string]$request.key) }
      'set' { [MoriDisplays]::Write([string]$request.key, [double]$request.value); $result = $null }
      'setEnabled' {
        if ($null -eq $request.enabled) { throw 'Missing enabled flag.' }
        [MoriDisplays]::SetEnabled([string]$request.key, [bool]$request.enabled); $result = $null
      }
      'isOnline' { $result = [MoriDisplays]::IsOnline([string]$request.key) }
      default { throw 'Unknown display operation.' }
    }
    $response = @{ result=$result }
  } catch { $response = @{ error=$_.Exception.Message } }
  [Console]::WriteLine((ConvertTo-Json -InputObject $response -Depth 5 -Compress))
}
`;
