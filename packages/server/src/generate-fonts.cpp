// cspell:word allfontsgen fontengine
/**
 * Runs Euro-Office's font scan from the desktop app's `libgraphics`, the way DocumentServer's
 * `allfontsgen` does, since `allfontsgen` itself ships only for Linux.
 *
 * Usage: generate-fonts <selection-dir> <all-fonts-js> <images-dir> <font-dir>...
 *
 * It leaves out the web fonts, which the server serves straight from the font folders.
 */

#include <codecvt>
#include <locale>
#include <string>
#include <vector>

namespace NSFonts {
class IApplicationFonts;
}

/** Matches `DesktopEditor/fontengine/ApplicationFontsWorker.h` in `Euro-Office/core`. */
class __attribute__((visibility("default"))) CApplicationFontsWorker {
public:
    bool m_bIsUseSystemFonts;
    bool m_bIsUseSystemUserFonts;
    std::vector<std::wstring> m_arAdditionalFolders;
    std::wstring m_sDirectory;
    bool m_bIsUseOpenType;
    bool m_bIsUseAllVersions;
    bool m_bIsNeedThumbnails;
    bool m_bIsRemoveOldThumbnails;
    bool m_bSeparateThumbnails;
    std::vector<double> m_arThumbnailsScales;
    bool m_bIsGenerateThumbnailsEA;
    std::wstring m_sThumbnailsDirectory;
    std::wstring m_sAllFontsJSPath;
    std::wstring m_sWebAllFontsJSPath;
    std::wstring m_sWebFontsDirectory;
    bool m_bIsCleanDirectory;

private:
    void *m_pInternal;

public:
    CApplicationFontsWorker();
    ~CApplicationFontsWorker();
    NSFonts::IApplicationFonts *Check();
    void CheckThumbnails();
};

static std::wstring toWide(const char *arg) {
    return std::wstring_convert<std::codecvt_utf8<wchar_t>>().from_bytes(arg);
}

int main(int argc, char **argv) {
    if (argc < 5) {
        return 2;
    }
    CApplicationFontsWorker worker;
    worker.m_bIsCleanDirectory = false;
    worker.m_bIsRemoveOldThumbnails = true;
    /** On macOS this adds every font the user installed too, so system folders come in as arguments. */
    worker.m_bIsUseSystemFonts = false;
    worker.m_sDirectory = toWide(argv[1]);
    worker.m_sAllFontsJSPath = toWide(argv[2]);
    worker.m_sThumbnailsDirectory = toWide(argv[3]);
    for (int index = 4; index < argc; ++index) {
        worker.m_arAdditionalFolders.push_back(toWide(argv[index]));
    }
    worker.m_bIsNeedThumbnails = true;
    worker.m_bSeparateThumbnails = true;
    worker.m_bIsUseOpenType = true;
    worker.Check();
    worker.CheckThumbnails();
    return 0;
}
