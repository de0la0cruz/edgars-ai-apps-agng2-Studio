on run
    try
        do shell script "/usr/bin/test -x /Users/edgardelacruz/Documents/Codex/2026-10-29/dow/outputs/play-cerg-browser.command"
        do shell script "/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/outputs/play-cerg-browser.command"
    on error
        display alert "AGNG Play could not start" message "This app uses the Studio installation already on this Mac. Keep the original Studio and Codex folders in place. Use Check installed Studio.command for a status check." as warning
    end try
end run
