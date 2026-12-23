import «board-move-lines.def»

set_option velvet.semantics.termination "total"

prove_correct moveLines by
  velvet_vcgen [moveLines] with finish [moveLines_perm]
