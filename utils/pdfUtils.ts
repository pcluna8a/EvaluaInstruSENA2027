
// Declare the global pdfjsLib variable loaded from CDN
declare const pdfjsLib: any;

export const extractTextFromPdf = async (file: File): Promise<string> => {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    let fullText = '';

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map((item: any) => item.str).join(' ');
      fullText += `--- PÁGINA ${i} ---\n${pageText}\n`;
    }

    return fullText;
  } catch (error) {
    console.error('Error extracting PDF text:', error);
    throw new Error('No se pudo leer el archivo PDF. Asegúrese de que no esté encriptado.');
  }
};

export const convertPdfToImages = async (file: File): Promise<string[]> => {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const images: string[] = [];
    const totalPages = pdf.numPages;

    // Reducimos la escala de 1.5 a 1.1 para ahorrar espacio significativo
    // 1.1 es suficiente para que Gemini 1.5/2.5/3 haga un OCR perfecto
    for (let i = 1; i <= totalPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1.1 });
      
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      canvas.height = viewport.height;
      canvas.width = viewport.width;

      if (context) {
        await page.render({ canvasContext: context, viewport: viewport }).promise;
        // Bajamos la calidad de 0.85 a 0.6 para optimizar el peso del base64
        const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        images.push(dataUrl.split(',')[1]); 
      }
    }
    return images;
  } catch (error) {
    console.error('Error converting PDF to images:', error);
    return [];
  }
};
