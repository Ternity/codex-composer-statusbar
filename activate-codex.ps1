param([ValidateRange(1024,65535)][int]$Port = 9224)
$ErrorActionPreference = 'Stop'
if (-not ('CodexStatusbarActivation' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
    int ActivateApplication([In] string appUserModelId, [In] string arguments, [In] int options, [Out] out uint processId);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
class ApplicationActivationManager {}
public static class CodexStatusbarActivation {
    public static uint Activate(string id, string args) {
        uint pid;
        int result = ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(id, args, 0, out pid);
        if (result != 0) Marshal.ThrowExceptionForHR(result);
        return pid;
    }
}
'@
}
[CodexStatusbarActivation]::Activate('OpenAI.Codex_2p2nqsd0c76g0!App', "--remote-debugging-port=$Port")
