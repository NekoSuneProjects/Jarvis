using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

class Launcher {
    [STAThread]
    static int Main(string[] args) {
        bool test = Array.IndexOf(args, "--smoke-test") >= 0;
        string root = AppDomain.CurrentDomain.BaseDirectory;
        try {
            var start = new ProcessStartInfo(Path.Combine(root, "runtime", "node.exe"),
                test ? "desktop.mjs --smoke-test" : "desktop.mjs") {
                WorkingDirectory = Path.Combine(root, "core"),
                UseShellExecute = false,
                CreateNoWindow = true
            };
            using (var core = Process.Start(start)) {
                core.WaitForExit();
                if (core.ExitCode == 0) return 0;
                // Settings and logs are in %APPDATA% when installed, beside the app when portable.
                string logs = File.Exists(Path.Combine(root, "portable.txt"))
                    ? Path.Combine(root, "logs", "core.log")
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "NekoSune Jarvis", "logs", "core.log");
                throw new Exception("Jarvis could not start. Another program may be using port 3000.\n\nDetails are in " + logs);
            }
        } catch (Exception e) {
            if (!test) MessageBox.Show(e.Message, "NekoSune Jarvis");
            return 1;
        }
    }
}
