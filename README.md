# DECO: Dense Estimation of 3D Human-Scene Contact in the Wild [ICCV 2023 (Oral)]

> [**DECO: Dense Estimation of 3D Human-Scene Contact in the Wild**](https://openaccess.thecvf.com/content/ICCV2023/html/Tripathi_DECO_Dense_Estimation_of_3D_Human-Scene_Contact_In_The_Wild_ICCV_2023_paper.html)  
> [Shashank Tripathi](https://sha2nkt.github.io/), [Agniv Chatterjee](https://ac5113.github.io/), [Jean-Claude Passy](https://is.mpg.de/person/jpassy), [Hongwei Yi](https://xyyhw.top/), [Dimitrios Tzionas](https://ps.is.mpg.de/person/dtzionas), [Michael J. Black](https://ps.is.mpg.de/person/black)<br />
> *IEEE International Conference on Computer Vision (ICCV), 2023*


![DECO Contact Annotator showing a reference image and labeled contact regions on the SMPL mesh](assets/contact-annotator.png)


This repository provides a reproduced implementation of the dense contact annotation workflow described in Section 3.2 of the DECO paper. Given an image, we can paint the body regions touching an object or the scene on a neutral SMPL mesh. The tool saves contact annotation per image across all 6,890 vertices.



## Installation and Setup

Clone the github repositry of dense contact annotation tool.

```bash
git clone https://github.com/dqj5182/deco_annotation_tool.git
cd deco_annotation_tool
```

Create conda environment, activate it, and install the required dependencies.

```bash
conda create -n deco python=3.9 -y
conda activate deco
python -m pip install -r annotation/requirements.txt
```

## Run the annotation tool on images

From the repository root, start with the code below:

```bash
python -m annotation.app --port 1234
```

Open the local URL printed in the terminal. It would be `http://127.0.0.1:1234`.

1. Select a thumbnail in the image gallery or click **Upload image** to add a JPG, PNG, or WebP file. Each thumbnail shows whether its contact annotation has been saved.
2. Each image opens in **Orbit** mode. In **Draw** or **Erase**, hold the left mouse button and drag across the surface. Hold the scroll wheel and drag to pan in any mode. Release the button to stop. To identify an object, enter its name (for example, `sofa` or `phone`), click **Add label**, and paint with its color. Each vertex takes the most recently painted label. Brush size ranges from 1 (one vertex) to 10 (a 9 cm surface radius).
3. Click **Save contact** to write `output/<image filename>.npz` and mark the image completed. **Clear all draw** clears the drawing across all labels; save to apply the change.

Each archive contains two aligned arrays in SMPL vertex order. Both have shape `(6890,)`. The `contact` array contains 0 or 1 as `uint8`. The `semantic` array contains the object name as Unicode text, or an empty string for vertices without an object label. The `label_names` array preserves the palette order. Existing binary `.npy` annotations can be opened and saved in the new format.

```python
import numpy as np

with np.load("output/pexels-photo-207569.webp.npz", allow_pickle=False) as annotation:
    contact = annotation["contact"]
    semantic = annotation["semantic"]
    sofa_vertices = np.flatnonzero(semantic == "sofa")
```

## Citing

If you find this code useful for your research, please consider citing the following paper:

```bibtex
@InProceedings{tripathi2023deco,
    author = {Tripathi, Shashank and Chatterjee, Agniv and Passy, Jean-Claude and Yi, Hongwei and Tzionas, Dimitrios and Black, Michael J.},
    title = {{DECO}: Dense Estimation of {3D} Human-Scene Contact In The Wild},
    booktitle = {Proceedings of the IEEE/CVF International Conference on Computer Vision (ICCV)},
    month = {October},
    year = {2023},
    pages = {8001-8013}
}
```
