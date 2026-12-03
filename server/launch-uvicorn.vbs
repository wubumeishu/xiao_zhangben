Set ws = CreateObject("WScript.Shell")
ws.CurrentDirectory = "I:\xiao-zhangben\server"
cmdStr = "cmd /c ""I:\xiao-zhangben\server\.venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8096 --log-level info 1>"I:\xiao-zhangben\server\uvicorn-run.log" 2>"I:\xiao-zhangben\server\uvicorn-run.err.log""
ws.Run cmdStr, 0, False
