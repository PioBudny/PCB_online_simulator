// The names of library files that can be opened: Altium's, and single files of KiCad.
export const LIB_FILES = '.SchLib,.PcbLib,.IntLib,.kicad_sym,.kicad_mod';
export const isLibraryName = (name: string) => /\.(schlib|pcblib|intlib|kicad_sym|kicad_mod)$/i.test(name);
