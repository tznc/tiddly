import «zettel-core.def»

set_option velvet.semantics.termination "total"

prove_correct generateZettelId by
  velvet_vcgen [generateZettelId] with finish [String.empty_append, String.append_empty]

prove_correct uniqueZettelTitle by
  velvet_vcgen [uniqueZettelTitle] with finish [String.empty_append, String.append_empty]
