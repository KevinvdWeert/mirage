package cmd

func applyResumeEnv(env map[string]string, thread string, latest bool) {
	switch {
	case latest:
		env["MIRAGE_RESUME_LATEST"] = "true"
	case thread == "picker":
		env["MIRAGE_RESUME_PICKER"] = "true"
	case thread != "":
		env["MIRAGE_THREAD_ID"] = thread
	}
}
