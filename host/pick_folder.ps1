param(
    [string]$Title = "Select Aether Core Folder",
    [string]$InitialDir = ""
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AetherModernFolderPicker {
    [ComImport]
    [Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    [ClassInterface(ClassInterfaceType.None)]
    private class FileOpenDialogRCW {}

    [ComImport]
    [Guid("42f85136-db7e-439c-85f1-e4075d135fc8")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog {
        [PreserveSig] int Show(IntPtr hwndOwner);
        void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
        void SetFileTypeIndex(uint iFileType);
        void GetFileTypeIndex(out uint piFileType);
        void Advise(IntPtr pfde, out uint pdwCookie);
        void Unadvise(uint dwCookie);
        void SetOptions(uint fos);
        void GetOptions(out uint pfos);
        void SetDefaultFolder(IShellItem psi);
        void SetFolder(IShellItem psi);
        void GetFolder(out IShellItem ppsi);
        void GetCurrentSelection(out IShellItem ppsi);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
        void GetResult(out IShellItem ppsi);
    }

    [ComImport]
    [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    public static string PickFolder(string title, string initialDir) {
        var dialog = (IFileOpenDialog)new FileOpenDialogRCW();
        try {
            uint options;
            dialog.GetOptions(out options);
            // FOS_PICKFOLDERS (0x20) | FOS_FORCEFILESYSTEM (0x40) | FOS_PATHMUSTEXIST (0x800)
            dialog.SetOptions(options | 0x20u | 0x40u | 0x800u);
            if (!string.IsNullOrWhiteSpace(title)) {
                dialog.SetTitle(title);
            }
            if (!string.IsNullOrWhiteSpace(initialDir) && System.IO.Directory.Exists(initialDir)) {
                Guid shellItemGuid = typeof(IShellItem).GUID;
                IShellItem folderItem;
                if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref shellItemGuid, out folderItem) == 0 && folderItem != null) {
                    dialog.SetFolder(folderItem);
                    Marshal.ReleaseComObject(folderItem);
                }
            }
            IntPtr hwnd = GetForegroundWindow();
            int hr = dialog.Show(hwnd);
            if (hr != 0) return "";
            IShellItem resultItem;
            dialog.GetResult(out resultItem);
            if (resultItem == null) return "";
            try {
                string path;
                resultItem.GetDisplayName(0x80058000u, out path); // SIGDN_FILESYSPATH
                return path ?? "";
            } finally {
                Marshal.ReleaseComObject(resultItem);
            }
        } finally {
            Marshal.ReleaseComObject(dialog);
        }
    }
}
"@

$picked = [AetherModernFolderPicker]::PickFolder($Title, $InitialDir)
if (-not [string]::IsNullOrWhiteSpace($picked)) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output ("PICKED:" + $picked)
}
