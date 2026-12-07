' Ideal Studio POS - 100% Silent Windowless Launcher
' Powered by AK Nexus (03325436545)
Option Explicit

On Error Resume Next

Dim http, isRunning, WshShell, FSO, currentDir
isRunning = False

Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")
currentDir = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = currentDir

' 1. Check if POS is already running on port 5000 silently (Zero console/CMD flash!)
Err.Clear
http.open "GET", "http://127.0.0.1:5000/api/system/info", False
http.setTimeouts 300, 300, 300, 300
http.send

If Err.Number = 0 Then
    If http.status = 200 Then
        isRunning = True
    End If
End If
Err.Clear

' 2. If not running, launch portable Python runtime silently (Zero console flash!)
If Not isRunning Then
    If FSO.FileExists(currentDir & "\python_runtime\pythonw.exe") Then
        WshShell.Run """" & currentDir & "\python_runtime\pythonw.exe"" """ & currentDir & "\app.py""", 0, False
    ElseIf FSO.FileExists(currentDir & "\IdealStudioServer.exe") Then
        WshShell.Run """" & currentDir & "\IdealStudioServer.exe""", 0, False
    Else
        WshShell.Run "pythonw.exe app.py", 0, False
    End If
    
    ' Wait until the server starts responding (max 10 seconds, checking every 500ms)
    Dim attempts
    attempts = 0
    Do While attempts < 20
        WScript.Sleep 500
        Err.Clear
        Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
        http.open "GET", "http://127.0.0.1:5000/api/system/info", False
        http.setTimeouts 300, 300, 300, 300
        http.send
        If Err.Number = 0 Then
            If http.status = 200 Then
                Exit Do
            End If
        End If
        attempts = attempts + 1
    Loop
End If

' 3. Open browser directly to POS Portal
WshShell.Run "http://localhost:5000"
