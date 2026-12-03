Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "C:\Users\Bhumith\kiks-outreach"
WshShell.Run "node ""C:\Users\Bhumith\kiks-outreach\server\watchdog.js""", 0, False
