using Windows.Storage.Streams;
using Windows.ApplicationModel.Activation;
using Windows.ApplicationModel.DataTransfer;
using Windows.Storage;
using System.Diagnostics;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        if (Microsoft.Windows.AppLifecycle.AppInstance.GetCurrent().GetActivatedEventArgs().Data is not
                ShareTargetActivatedEventArgs args)
            return;
        var share = args.ShareOperation;
        using var form = new Form { Text = "Portal", Width = 420, Height = 140 };
        using var cancel = new CancellationTokenSource();
        var button = new Button { Text = "Cancel import", Dock = DockStyle.Fill };
        button.Click += (_, _) => cancel.Cancel();
        form.Controls.Add(button);
        form.ControlBox = false;
        form.Shown += async (_, _) =>
        {
            var staging =
                Path.Combine(ApplicationData.Current.LocalCacheFolder.Path, "Shares", Guid.NewGuid().ToString("N"));
            var started = false;
            try
            {
                share.ReportStarted();
                Directory.CreateDirectory(staging);
                foreach (var previous in Directory.EnumerateDirectories(Path.GetDirectoryName(staging)!))
                {
                    if (!Guid.TryParseExact(Path.GetFileName(previous), "N", out _)) continue;
                    try
                    {
                        if (Directory.GetLastWriteTimeUtc(previous) < DateTime.UtcNow.AddDays(-2))
                            Directory.Delete(previous, true);
                    }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }
                var folder = await StorageFolder.GetFolderFromPathAsync(staging);
                var paths = new List<string>();
                var data = share.Data;
                if (data.Contains(StandardDataFormats.StorageItems))
                    foreach (var item in await data.GetStorageItemsAsync())
                    {
                        cancel.Token.ThrowIfCancellationRequested();
                        if (item is not StorageFile file)
                            throw new IOException("Select files only.");
                        var copy = await file.CopyAsync(folder, file.Name, NameCollisionOption.GenerateUniqueName)
                                       .AsTask(cancel.Token);
                        paths.Add(copy.Path);
                    }
                if (paths.Count == 0 && data.Contains(StandardDataFormats.Bitmap))
                {
                    var image = await data.GetBitmapAsync();
                    using var input = await image.OpenReadAsync();
                    var bitmap = await folder.CreateFileAsync("Image.bmp", CreationCollisionOption.GenerateUniqueName);
                    using var output = await bitmap.OpenAsync(FileAccessMode.ReadWrite);
                    await RandomAccessStream.CopyAsync(input, output).AsTask(cancel.Token);
                    paths.Add(bitmap.Path);
                }
                string? text = data.Contains(StandardDataFormats.WebLink) ? (await data.GetWebLinkAsync()).AbsoluteUri
                               : data.Contains(StandardDataFormats.Text)  ? await data.GetTextAsync()
                                                                          : null;
                if (!string.IsNullOrEmpty(text))
                {
                    var message =
                        await folder.CreateFileAsync("Message.txt", CreationCollisionOption.GenerateUniqueName);
                    await FileIO.WriteTextAsync(message, text);
                    paths.Add(message.Path);
                }
                cancel.Token.ThrowIfCancellationRequested();
                if (paths.Count == 0)
                    throw new IOException("No supported items.");
                share.ReportDataRetrieved();
                var info = new ProcessStartInfo(
                    Path.Combine(AppContext.BaseDirectory, "Portal.exe")) { UseShellExecute = false };
                info.ArgumentList.Add("--share");
                foreach (var path in paths)
                    info.ArgumentList.Add(path);
                using var process = Process.Start(info) ?? throw new IOException("Could not start Portal.");
                started = true;
                share.ReportCompleted();
            }
            catch (Exception e)
            {
                share.ReportError(e.Message);
            }
            finally
            {
                form.Close();
                if (!started && Directory.Exists(staging))
                    Directory.Delete(staging, true);
            }
        };
        Application.Run(form);
    }
}
