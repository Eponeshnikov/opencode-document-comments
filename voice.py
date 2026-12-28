"""Feed a single in-memory voice comment to Hex's installed transcription model."""
import os
import base64
import subprocess
import sys

def transcribe(stream):
    data = base64.b64decode(stream.read(6_666_672), validate=True)
    if not (44 <= len(data) <= 5_000_000 and data[:4] == b'RIFF' and data[8:12] == b'WAVE'):
        raise ValueError('Invalid WAV')
    with os.fdopen(os.memfd_create('comment.wav'), 'wb') as audio:
        audio.write(data)
        audio.seek(0)
        fd = audio.fileno()
        result = subprocess.run(['hex', 'transcribe', f'/proc/self/fd/{fd}'],
                                pass_fds=(fd,), capture_output=True, timeout=100, check=True)
    return result.stdout.decode('utf8').strip()

if __name__ == '__main__':
    try:
        print(transcribe(sys.stdin.buffer))
    except (ValueError, OSError, subprocess.SubprocessError):
        sys.exit(1)
