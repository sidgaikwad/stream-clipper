# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["opencv-python-headless>=4.10,<5"]
# ///
# Finds the faces in a video with YuNet, OpenCV's small open face detector, a few times a second, and prints one JSON line per frame it looked at: when it is and each face in it as fractions of the frame. Run by faces.ts through `uv run --script`, which installs OpenCV above once.
import json
import sys

import cv2

model, video, every_ms = sys.argv[1], sys.argv[2], float(sys.argv[3])
capture = cv2.VideoCapture(video)
if not capture.isOpened():
    sys.exit(f"could not open {video}")
fps = capture.get(cv2.CAP_PROP_FPS) or 30
width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
# Frames are looked at 640 pixels wide, which finds a face as small as a facecam's and keeps it fast.
scale = min(1.0, 640 / width)
size = (round(width * scale), round(height * scale))
detector = cv2.FaceDetectorYN.create(model, "", size, 0.7, 0.3, 20)
step = max(1, round(fps * every_ms / 1000))
index = 0
while capture.grab():
    if index % step == 0:
        ok, frame = capture.retrieve()
        if not ok:
            break
        _, found = detector.detect(cv2.resize(frame, size))
        faces = [
            {
                "height": float(face[3]) / size[1],
                "score": round(float(face[14]), 3),
                "width": float(face[2]) / size[0],
                "x": float(face[0]) / size[0],
                "y": float(face[1]) / size[1],
            }
            for face in ([] if found is None else found)
        ]
        print(json.dumps({"at": round(index * 1000 / fps), "faces": faces}), flush=True)
    index += 1
