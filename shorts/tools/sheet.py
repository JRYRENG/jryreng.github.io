import sys
from PIL import Image
out = sys.argv[1]; files = sys.argv[2:]
ims = [Image.open(f).resize((270, 480), Image.NEAREST) for f in files]
W = Image.new('RGB', (270 * len(ims), 480)); [W.paste(im, (i * 270, 0)) for i, im in enumerate(ims)]; W.save(out)
