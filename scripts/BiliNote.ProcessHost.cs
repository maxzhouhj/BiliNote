using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

// Only the launcher owns the non-inherited job handle. Windows closes it even
// when the console's X or Task Manager terminates the launcher.
public static class BiliNoteProcessHost
{
    private static IntPtr job;
    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimits BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimits info, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    public static void AttachLauncher()
    {
        job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        var limits = new ExtendedLimits();
        limits.BasicLimitInformation.LimitFlags = 0x2000; // KILL_ON_JOB_CLOSE
        if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits)))
            throw new Win32Exception();
        // Children inherit job membership from birth: no spawn/assign race.
        if (!AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle))
            throw new Win32Exception();
    }
    public static Process Start(string executable, string arguments, string cwd, string logPrefix)
    {
        var info = new ProcessStartInfo(executable, arguments);
        info.WorkingDirectory = cwd;
        info.UseShellExecute = false;
        info.CreateNoWindow = logPrefix != null;
        info.RedirectStandardOutput = logPrefix != null;
        info.RedirectStandardError = logPrefix != null;
        var process = new Process();
        process.StartInfo = info;
        if (logPrefix != null)
        {
            // C# handlers run independently of PowerShell's runspace.
            var stdout = new StreamWriter(logPrefix + ".out.log", true) { AutoFlush = true };
            var stderr = new StreamWriter(logPrefix + ".err.log", true) { AutoFlush = true };
            process.OutputDataReceived += (sender, e) => { if (e.Data != null) stdout.WriteLine(e.Data); };
            process.ErrorDataReceived += (sender, e) => { if (e.Data != null) stderr.WriteLine(e.Data); };
        }
        process.Start();
        if (logPrefix != null)
        {
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
        }
        return process;
    }
    public static void StopAll(uint exitCode)
    {
        // Includes the launcher; write diagnostics before this call.
        if (job != IntPtr.Zero && !TerminateJobObject(job, exitCode))
            throw new Win32Exception();
    }
}
