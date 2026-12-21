' Скрытый запуск «будильника» sniper-signals — БЕЗ окна консоли.
' Планировщик задач Windows запускает: wscript.exe //B //Nologo "<путь>\tools\dispatch-hidden.vbs"
' (0 = скрытое окно, False = не ждать завершения).
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\Users\amin\.cline\data\workspaces\chat\sniper-signals"
sh.Run """C:\Program Files\nodejs\node.exe"" ""C:\Users\amin\.cline\data\workspaces\chat\sniper-signals\tools\dispatch.mjs"" loop", 0, False
