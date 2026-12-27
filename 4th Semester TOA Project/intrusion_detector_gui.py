import re
from collections import defaultdict
import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext
import os
from datetime import datetime

class AttackDFA:
    """
    A true TOA Finite State Automaton.
    Processes the log line through explicit state transitions.
    States:
      0: Normal (Initial State)
      1: Suspicious Page accessed
      2: Intrusion Detected (Accepting/Final State for attacks)
    """
    def __init__(self):
        self.states = {0: "Normal", 1: "Suspicious", 2: "Intrusion Detected"}

    def transition(self, log_line):
        line_lower = log_line.lower()
        state = 0  # Start at Initial State

        # Tokenize or extract structural components to simulate a string-processing automaton
        # 1. Check for Critical Attack Signatures (State 0 -> State 2)
        sql_pattern = r"(select|union|drop|insert|or 1=1|--|exec).*(?:=|--|\?|&|post)"
        xss_pattern = r"(<script|javascript:|onerror=|alert\(|%3cscript|%3c%2fscript)"
        traversal_pattern = r"(\.\./|\.\.\\|%2e%2e|../../|passwd|shadow|etc/)"

        if re.search(sql_pattern, line_lower) or re.search(xss_pattern, line_lower) or re.search(traversal_pattern, line_lower):
            state = 2  # Transition to Accepting State: Intrusion Detected
            return state

        # 2. Check for Suspicious Access Signatures (State 0 -> State 1)
        suspicious_pages = r"(wp-login|phpmyadmin|admin\.php|login\.php\?user=admin|/admin)"
        if re.search(suspicious_pages, line_lower):
            state = 1  # Transition to Intermediate State: Suspicious
            return state

        return state  # Remains in State 0 (Normal)

class IntrusionDetector:
    def __init__(self):
        self.dfa = AttackDFA()
        self.ip_attempts = defaultdict(int)
        self.suspicious_ips = set()

    def analyze_log(self, log_line):
        result = {
            'line': log_line.strip(),
            'risk': 'SAFE',
            'reasons': [],
            'dfa_state': 'Normal'
        }
        
        if not log_line.strip():
            return None

        # Brute Force Sub-Automaton (Tracks state accumulation per IP)
        ip_match = re.search(r'\b(?:\d{1,3}\.){3}\d{1,3}\b', log_line)
        ip = ip_match.group(0) if ip_match else None
        
        if ip:
            self.ip_attempts[ip] += 1
            if self.ip_attempts[ip] >= 5:
                result['reasons'].append("Brute-force attempt (>=5 requests)")
                self.suspicious_ips.add(ip)
                result['risk'] = 'HIGH'

        # Process string through the formal DFA
        state = self.dfa.transition(log_line)
        result['dfa_state'] = self.dfa.states.get(state, "Normal")

        if state == 2:
            result['risk'] = 'CRITICAL'
            result['reasons'].append("Attack signature matched")
        elif state == 1:
            if result['risk'] == 'SAFE':
                result['risk'] = 'HIGH' 
            result['reasons'].append("Suspicious directory/page access")

        return result

class IntrusionDetectorGUI:
    def __init__(self, root):
        self.root = root
        self.root.title("Intrusion Pattern Detector - Theory of Automata")
        self.root.geometry("1050x800")
        self.root.configure(bg="#f0f2f5")
        
        self.detector = IntrusionDetector()
        self.results = []
        
        self.create_widgets()

    def create_widgets(self):
        # Header Panel (Fixed - removed 'padding=10')
        header_frame = tk.Frame(self.root, bg="#1a202c")
        header_frame.pack(fill=tk.X, ipady=10) # Handled padding via ipady instead
        
        title_label = tk.Label(header_frame, text="🛡️ Intrusion Pattern Detector", font=("Segoe UI", 18, "bold"), fg="#ffffff", bg="#1a202c")
        title_label.pack(pady=2)
        
        subtitle_label = tk.Label(header_frame, text="Formal Automata State Machine & Log Analyzer", font=("Segoe UI", 10, "italic"), fg="#a0aec0", bg="#1a202c")
        subtitle_label.pack()

        # Control System (Buttons)
        btn_frame = tk.Frame(self.root, bg="#f0f2f5")
        btn_frame.pack(pady=15)
        
        btn_style = {"font": ("Segoe UI", 10), "bg": "#ffffff", "fg": "#2d3748", "relief": "groove", "bd": 1, "padx": 10, "pady": 5}
        
        tk.Button(btn_frame, text="📁 Load Single Log", command=self.load_file, **btn_style).pack(side=tk.LEFT, padx=6)
        tk.Button(btn_frame, text="🗂️ Load Multiple Logs", command=self.load_multiple, **btn_style).pack(side=tk.LEFT, padx=6)
        tk.Button(btn_frame, text="⚡ Analyze System Logs", command=self.analyze, font=("Segoe UI", 10, "bold"), bg="#3182ce", fg="white", relief="flat", padx=12, pady=5).pack(side=tk.LEFT, padx=6)
        tk.Button(btn_frame, text="💾 Export Report", command=self.save_report, **btn_style).pack(side=tk.LEFT, padx=6)
        tk.Button(btn_frame, text="🔄 Reset Analyzer", command=self.clear_all, **btn_style).pack(side=tk.LEFT, padx=6)

        # Main Workspace
        workspace_frame = tk.Frame(self.root, bg="#f0f2f5")
        workspace_frame.pack(fill=tk.BOTH, expand=True, padx=20)

        # Input Area
        tk.Label(workspace_frame, text="Raw Network / Server Log Strings Input", font=("Segoe UI", 11, "bold"), fg="#2d3748", bg="#f0f2f5").pack(anchor="w", pady=2)
        self.input_text = scrolledtext.ScrolledText(workspace_frame, height=12, font=("Consolas", 10), bg="#ffffff", fg="#1a202c", insertbackground="black")
        self.input_text.pack(fill=tk.BOTH, expand=True, pady=5)

        # Output Reports Area
        tk.Label(workspace_frame, text="Automata Parsing Results & State Machine Summary", font=("Segoe UI", 11, "bold"), fg="#2d3748", bg="#f0f2f5").pack(anchor="w", pady=2)
        self.result_text = scrolledtext.ScrolledText(workspace_frame, height=18, font=("Consolas", 10), bg="#1e222b", fg="#e2e8f0", insertbackground="white")
        self.result_text.pack(fill=tk.BOTH, expand=True, pady=5)
        
        self.result_text.tag_config("CRITICAL", foreground="#f56565", font=("Consolas", 10, "bold"))
        self.result_text.tag_config("HIGH", foreground="#ed8936", font=("Consolas", 10, "bold"))
        self.result_text.tag_config("SUMMARY_HEADER", foreground="#63b3ed", font=("Consolas", 10, "bold"))
        self.result_text.tag_config("SAFE", foreground="#48bb78")

        # Footer Status Panel
        self.status = tk.Label(self.root, text="System Core Status: Ready", fg="#4a5568", bg="#e2e8f0", font=("Segoe UI", 9), anchor="w")
        self.status.pack(fill=tk.X, side=tk.BOTTOM, ipady=5)

    def load_file(self):
        file = filedialog.askopenfilename(filetypes=[("Log Files", "*.txt *.log"), ("All Files", "*.*")])
        if file:
            with open(file, 'r', encoding='utf-8') as f:
                self.input_text.delete(1.0, tk.END)
                self.input_text.insert(tk.END, f.read())
            self.status.config(text=f"System Status: Loaded context file '{os.path.basename(file)}'")

    def load_multiple(self):
        files = filedialog.askopenfilenames(filetypes=[("Log Files", "*.txt *.log"), ("All Files", "*.*")])
        if files:
            all_text = ""
            for fpath in files:
                with open(fpath, 'r', encoding='utf-8') as f:
                    all_text += f.read() + "\n"
            self.input_text.delete(1.0, tk.END)
            self.input_text.insert(tk.END, all_text)
            self.status.config(text=f"System Status: Successfully aggregated {len(files)} logs into memory Buffer.")

    def analyze(self):
        logs = [line for line in self.input_text.get(1.0, tk.END).splitlines() if line.strip()]
        if not logs:
            messagebox.showwarning("Automata Core Exception", "Log input segment is completely blank. Cannot execute transition tracking.")
            return

        self.results = []
        for line in logs:
            analysis = self.detector.analyze_log(line)
            if analysis:
                self.results.append(analysis)
                
        self.render_ui_report()

    def render_ui_report(self):
        self.result_text.delete(1.0, tk.END)
        
        critical_count = sum(1 for r in self.results if r['risk'] == 'CRITICAL')
        high_count = sum(1 for r in self.results if r['risk'] == 'HIGH')
        safe_count = len(self.results) - critical_count - high_count

        divider = "=" * 70 + "\n"
        self.result_text.insert(tk.END, divider)
        self.result_text.insert(tk.END, "               AUTOMATA ENGINE SECURITY REPORT SUMMARY\n", "SUMMARY_HEADER")
        self.result_text.insert(tk.END, divider)
        self.result_text.insert(tk.END, f" Total Network Strings Processed : {len(self.results)}\n")
        self.result_text.insert(tk.END, f" CRITICAL Accepting States       : {critical_count}\n", "CRITICAL")
        self.result_text.insert(tk.END, f" HIGH Risk State Anomalies       : {high_count}\n", "HIGH")
        self.result_text.insert(tk.END, f" SAFE Regular Strings            : {safe_count}\n", "SAFE")
        self.result_text.insert(tk.END, f" Suspicious Correlated Attacker IPs: {list(self.detector.suspicious_ips)[:10]}\n")
        self.result_text.insert(tk.END, divider + "\n")

        for res in self.results:
            if res['risk'] == 'CRITICAL':
                self.result_text.insert(tk.END, f"[CRITICAL] {res['line']}\n", "CRITICAL")
                self.result_text.insert(tk.END, f" ↳ Automata Final State : {res['dfa_state']}\n")
                self.result_text.insert(tk.END, f" ↳ Threat Vectors Identified : {', '.join(res['reasons'])}\n\n")
            elif res['risk'] == 'HIGH':
                self.result_text.insert(tk.END, f"[HIGH RISK] {res['line']}\n", "HIGH")
                self.result_text.insert(tk.END, f" ↳ Automata Final State : {res['dfa_state']}\n")
                self.result_text.insert(tk.END, f" ↳ Threat Vectors Identified : {', '.join(res['reasons'])}\n\n")
            else:
                self.result_text.insert(tk.END, f"[SAFE] {res['line']}\n", "SAFE")
                self.result_text.insert(tk.END, f" ↳ Automata Final State : {res['dfa_state']}\n\n")
                
        self.status.config(text=f"Analysis Complete. Found {critical_count} CRITICAL attacks.")

    def save_report(self):
        if not self.results:
            messagebox.showwarning("Output Error", "The execution buffer is empty. Please process data strings before exporting.")
            return
        filename = filedialog.asksaveasfilename(defaultextension=".txt", filetypes=[("Text File", "*.txt")])
        if filename:
            with open(filename, 'w', encoding='utf-8') as f:
                f.write(self.result_text.get(1.0, tk.END))
            messagebox.showinfo("Export Engine", "System state summary saved successfully.")

    def clear_all(self):
        self.input_text.delete(1.0, tk.END)
        self.result_text.delete(1.0, tk.END)
        self.results = []
        self.detector = IntrusionDetector()
        self.status.config(text="System Core Status: Purged & Re-initialized")

if __name__ == "__main__":
    root = tk.Tk()
    root.geometry("1050x800")
    app = IntrusionDetectorGUI(root)
    root.mainloop()