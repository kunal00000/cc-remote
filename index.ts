import { exec } from "node:child_process";

function executeCommand(command: string): void {
  const child = exec(command, (error, stdout, stderr) => {
    if (error) {
      console.error(`Error executing command: ${error}`);
    } else {
      console.log(`Command output: ${stdout}`);
    }
  });

  child.on("error", (err) => {
    console.error(`Failed to start command: ${err}`);
  });

  child.on("exit", (code, signal) => {
    if (code !== null) {
      console.log(`Command exited with code: ${code}`);
    } else {
      console.log(`Command was killed by signal: ${signal}`);
    }
  });

  child.on("close", (code) => {
    console.log(`Command closed with code: ${code}`);
  });
}

executeCommand("echo node is running");
executeCommand("ls");
