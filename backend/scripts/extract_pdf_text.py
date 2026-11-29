import sys

from pypdf import PdfReader


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: extract_pdf_text.py <pdf-path>")

    reader = PdfReader(sys.argv[1])
    text = "\n\f\n".join(page.extract_text() or "" for page in reader.pages)
    sys.stdout.buffer.write(text.encode("utf-8"))


if __name__ == "__main__":
    main()
